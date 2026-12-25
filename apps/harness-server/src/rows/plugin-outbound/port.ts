import { placedValue } from '@omne-harness/credential-place'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import type { PortAnswer, PortData, PortFactory } from '@omne-harness/plugin-protocol'
import { mayLeave, type BeforeOutbound } from '../../outbound-gate.ts'
import type { Send } from './client.ts'
import type { OutboundFacts } from './facts.ts'
import {
  answered,
  credentialDeclared,
  hostDeclared,
  outgoing,
  readRequest,
  refused,
  type Injected,
  type OutboundRequest,
} from './request.ts'

export const OUTBOUND_PORT = 'outbound'

export type OutboundPortDeps = Readonly<{
  facts: OutboundFacts
  send: Send
  pass: BeforeOutbound
  maxBodyBytes: number
}>

const unavailable = (reason: string): PortAnswer => ({ outcome: 'unavailable', reason })
const NOT_ON_DISK = unavailable('storage-not-on-disk')

type Credential =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'injected'; injected: Injected; secret: string }>

async function credentialOf(
  deps: OutboundPortDeps,
  caller: PortCaller,
  request: OutboundRequest,
  outbound: Parameters<typeof credentialDeclared>[1],
): Promise<Credential | PortAnswer> {
  const name = request.credential
  if (name === undefined) return { kind: 'none' }
  const declared = credentialDeclared(name, outbound)
  if (declared === undefined) return refused(`credential-not-declared: ${name}`)
  const secret = await deps.facts.secret(caller.tenant, caller.plugin, name)
  if (secret.kind === 'missing') return refused(`credential-missing: ${name}`)
  if (secret.kind === 'unavailable') return unavailable(secret.reason)
  const value = placedValue(declared.format, secret.value)
  const place = 'query' in declared ? { query: declared.query } : { header: declared.header }
  return { kind: 'injected', injected: { ...place, value }, secret: secret.value }
}

/** `request`: one HTTP request to a host this plugin declared, with a credential of its own put in by the host; the code never reads the secret. */
async function request(
  deps: OutboundPortDeps,
  caller: PortCaller,
  input: PortData,
): Promise<PortAnswer> {
  const read = readRequest(input, deps.maxBodyBytes)
  if (read.kind === 'refused') return read.answer
  const declared = await deps.facts.declared(caller.tenant, caller.plugin)
  if (declared.kind === 'unavailable') return unavailable(declared.reason)
  if (declared.kind === 'not-held')
    return refused(`not-held: ${caller.plugin} is not held and enabled by this tenant`)
  if (!hostDeclared(read.request.host, declared.outbound))
    return refused(`host-not-declared: ${read.request.host}`)
  const credential = await credentialOf(deps, caller, read.request, declared.outbound)
  if ('outcome' in credential) return credential
  const injected = credential.kind === 'injected' ? credential : undefined
  const out = outgoing(read.request, injected?.injected)
  if (out === undefined)
    return refused('invalid-request: the host and path do not make one address')
  if (!(await mayLeave(deps.pass))) return NOT_ON_DISK
  const sent = await deps.send(out)
  switch (sent.kind) {
    case 'received':
      return answered(sent.received, injected?.secret)
    case 'too-large':
      return refused(`body-too-large: the response body is over ${deps.maxBodyBytes} bytes`)
    case 'timeout':
      return { outcome: 'unknown' }
    case 'network':
      return refused(`network: ${sent.diagnostic}`)
  }
}

/** The port `outbound`: the only way the code of a plugin reaches the network. */
export function outboundPort(deps: OutboundPortDeps): PortFactory<PortCaller> {
  return caller => ({ request: input => request(deps, caller, input) })
}

const ANSWERS =
  'done with { status, headers, body } and encoding: base64 when the body is not UTF-8 (redirects are answered as they are, not followed; set-cookie and any header that carries the secret are left out, and the text of the body has *** where the secret was); refused with host-not-declared, credential-not-declared, credential-missing, not-held, invalid-request, body-too-large or network, each with what it is about; unavailable; unknown when the time ran out, and it is not sent again'

export const outboundPortEntry = (deps: OutboundPortDeps) => ({
  point: PORTS_POINT,
  key: OUTBOUND_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${OUTBOUND_PORT}@plugin-outbound`,
  item: {
    make: outboundPort(deps),
    methods: {
      request: {
        takes: {
          kind: 'object',
          fields: {
            method: {
              shape: {
                kind: 'literal',
                values: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'],
              },
            },
            host: {
              shape: { kind: 'text' },
              says: 'one this plugin declared in server.outbound.hosts, as written there',
            },
            path: {
              shape: { kind: 'pattern', pattern: '^/', says: 'a path from the root' },
              says: 'starts with / and may carry a query',
            },
            headers: {
              optional: true,
              shape: { kind: 'record', value: { kind: 'text' } },
              says: 'none of host, connection, content-length, transfer-encoding, keep-alive, upgrade, te, trailer or proxy-*',
            },
            body: { shape: { kind: 'text' }, optional: true },
            credential: {
              shape: { kind: 'text' },
              optional: true,
              says: 'one of server.outbound.credentials; the host puts its secret in the header or the parameter that one names',
            },
          },
        },
        carriesCredential: true,
        answers: ANSWERS,
      },
    },
    example:
      '{"port": "outbound", "method": "request", "input": {"method": "GET", "host": "api.example.com", "path": "/v1/things"}}',
  } satisfies PortItem,
})
