import type {
  Outbound,
  OutboundCredential,
  PortAnswer,
  PortData,
} from '@omne-harness/plugin-protocol'

export const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] as const
export type OutboundMethod = (typeof METHODS)[number]

/** One request as the code of a plugin wrote it: data alone, before any of it is checked against what the plugin declared. */
export type OutboundRequest = Readonly<{
  method: OutboundMethod
  host: string
  path: string
  headers: Readonly<Record<string, string>>
  body?: string
  credential?: string
}>

export type Outgoing = Readonly<{
  url: string
  method: OutboundMethod
  headers: Readonly<Record<string, string>>
  body?: string
}>

export type Received = Readonly<{
  status: number
  headers: readonly (readonly [string, string])[]
  bytes: Uint8Array
}>

export type Read =
  | Readonly<{ kind: 'read'; request: OutboundRequest }>
  | Readonly<{ kind: 'refused'; answer: PortAnswer }>

export type Injected = Readonly<{ header: string; value: string }>

const FORBIDDEN = new Set([
  'host',
  'connection',
  'content-length',
  'transfer-encoding',
  'keep-alive',
  'upgrade',
  'te',
  'trailer',
])
const TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u
const UNSAFE_VALUE = /[\r\n\0]/u
const UNSAFE_PATH = /[\0- #\u007f]/u
const PLAIN_HOSTS = new Set(['127.0.0.1', 'localhost'])

export const refused = (reason: string): PortAnswer => ({ outcome: 'refused', reason })
const invalid = (why: string): Read => ({
  kind: 'refused',
  answer: refused(`invalid-request: ${why}`),
})

const isFields = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function headersOf(value: unknown): Readonly<Record<string, string>> | string {
  if (value === undefined) return {}
  if (!isFields(value)) return 'headers is not an object of texts'
  for (const [name, text] of Object.entries(value)) {
    if (typeof text !== 'string') return `the header ${name} is not text`
    if (!TOKEN.test(name)) return `${JSON.stringify(name)} is not a header name`
    const lower = name.toLowerCase()
    if (FORBIDDEN.has(lower) || lower.startsWith('proxy-'))
      return `the header ${lower} is set by the host, not by the code`
    if (UNSAFE_VALUE.test(text)) return `the header ${lower} has a line break in its value`
  }
  return value as Readonly<Record<string, string>>
}

/** The request a plugin's code wrote, or the first thing that is wrong with it; a body over the limit is refused before anything else is looked at. */
export function readRequest(input: PortData, maxBodyBytes: number): Read {
  if (!isFields(input)) return invalid('the request is not an object')
  const { method, host, path, headers, body, credential } = input
  const known = METHODS.find(each => each === method)
  if (known === undefined) return invalid(`the method is not one of ${METHODS.join(', ')}`)
  if (typeof host !== 'string' || host === '') return invalid('host is not text')
  if (typeof path !== 'string' || !path.startsWith('/') || path.startsWith('//'))
    return invalid('path does not start with one /')
  if (UNSAFE_PATH.test(path)) return invalid('path has a space, a control character or a #')
  const written = headersOf(headers)
  if (typeof written === 'string') return invalid(written)
  if (body !== undefined && typeof body !== 'string') return invalid('body is not text')
  if (body !== undefined && (known === 'GET' || known === 'HEAD'))
    return invalid(`a ${known} request has no body`)
  if (body !== undefined && Buffer.byteLength(body, 'utf8') > maxBodyBytes)
    return {
      kind: 'refused',
      answer: refused(`body-too-large: the request body is over ${maxBodyBytes} bytes`),
    }
  if (credential !== undefined && (typeof credential !== 'string' || credential === ''))
    return invalid('credential is not the name of a credential')
  return {
    kind: 'read',
    request: {
      method: known,
      host: host.toLowerCase(),
      path,
      headers: written,
      ...(body !== undefined && { body }),
      ...(credential !== undefined && { credential }),
    },
  }
}

/** Whether the plugin declared the host: written as the manifest writes it, compared whole once lower-cased. */
export const hostDeclared = (host: string, outbound: Outbound | undefined): boolean =>
  outbound?.hosts.includes(host.toLowerCase()) === true

export const credentialDeclared = (
  name: string,
  outbound: Outbound | undefined,
): OutboundCredential | undefined => outbound?.credentials?.find(each => each.name === name)

/** The value of the credential header as the declaration writes it: its one `{}` is where the secret goes. */
export const credentialValue = (format: string, secret: string): string =>
  format.replace('{}', () => secret)

const schemeOf = (host: string): string =>
  PLAIN_HOSTS.has(host.replace(/:\d+$/u, '')) ? 'http' : 'https'

/** The request as it leaves: plain http to this machine alone, the code's header of the credential's name replaced by the credential. */
export function outgoing(request: OutboundRequest, injected?: Injected): Outgoing | undefined {
  const base = `${schemeOf(request.host)}://${request.host}`
  let url: URL
  try {
    url = new URL(`${base}${request.path}`)
    if (url.host !== new URL(base).host) return undefined
  } catch {
    return undefined
  }
  const kept = Object.entries(request.headers).filter(
    ([name]) => injected === undefined || name.toLowerCase() !== injected.header.toLowerCase(),
  )
  const headers = Object.fromEntries(
    injected === undefined ? kept : [...kept, [injected.header, injected.value]],
  )
  const body = request.body === undefined ? {} : { body: request.body }
  return { url: url.href, method: request.method, headers, ...body }
}

function textOf(bytes: Uint8Array): Readonly<{ body: string; encoding?: 'base64' }> {
  try {
    return { body: new TextDecoder('utf-8', { fatal: true }).decode(bytes) }
  } catch {
    return { body: Buffer.from(bytes).toString('base64'), encoding: 'base64' }
  }
}

/** The answer the code reads: no `set-cookie`, and no header whose value carries the secret this request was given. */
export function answered(received: Received, secret?: string): PortAnswer {
  const headers = received.headers.filter(
    ([name, value]) =>
      name.toLowerCase() !== 'set-cookie' && (secret === undefined || !value.includes(secret)),
  )
  return {
    outcome: 'done',
    value: {
      status: received.status,
      headers: Object.fromEntries(headers.map(([name, value]) => [name.toLowerCase(), value])),
      ...textOf(received.bytes),
    },
  }
}
