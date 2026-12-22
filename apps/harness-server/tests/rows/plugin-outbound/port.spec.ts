import { createServer, type IncomingHttpHeaders, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { bindPorts, type Outbound, type PortAnswer } from '@omne-harness/plugin-protocol'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createSend } from '../../../src/rows/plugin-outbound/client.ts'
import type { OutboundFacts, SecretRead } from '../../../src/rows/plugin-outbound/facts.ts'
import { OUTBOUND_PORT, outboundPort } from '../../../src/rows/plugin-outbound/port.ts'

const SECRET = 's3cret-value'
const CALLER = { principal: 'alice-login', tenant: 'tenant-a', plugin: 'courier' }

type Seen = { method: string; url: string; headers: IncomingHttpHeaders; body: string }
const seen: Seen[] = []
let connections = 0
let server: Server
let host = ''

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => (body += chunk))
    req.on('end', () => {
      seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body })
      if (req.url === '/slow') return
      if (req.url === '/moved') {
        res.writeHead(302, { location: 'http://127.0.0.1:1/elsewhere' })
        return res.end()
      }
      if (req.url === '/big') return res.end('x'.repeat(65))
      res.writeHead(200, {
        'content-type': 'text/plain',
        'x-echo': String(req.headers['x-api-key'] ?? ''),
        'set-cookie': 'a=b',
      })
      res.end(req.url?.startsWith('/map') === true ? `no ${req.url}` : `got ${body}`)
    })
  })
  server.on('connection', () => (connections += 1))
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  host = `127.0.0.1:${String((server.address() as AddressInfo).port)}`
})
afterAll(async () => {
  server.closeAllConnections()
  await new Promise(resolve => server.close(resolve))
})
beforeEach(() => {
  seen.length = 0
  connections = 0
})

const CREDENTIAL = { name: 'token', title: 'Token', header: 'x-api-key', format: 'Key {}' }

function portOf(secret: SecretRead = { kind: 'value', value: SECRET }, outbound?: Outbound) {
  const facts: OutboundFacts = {
    declared: async () => ({
      kind: 'held',
      outbound: outbound ?? { hosts: [host], credentials: [CREDENTIAL] },
    }),
    secret: async () => secret,
  }
  const port = outboundPort({
    facts,
    send: createSend({ timeoutMs: 300, maxBodyBytes: 64 }),
    pass: () => Promise.resolve(),
    maxBodyBytes: 64,
  })
  const bound = bindPorts({ [OUTBOUND_PORT]: () => port }, CALLER)
  return (input: unknown): Promise<PortAnswer> =>
    bound.ports[OUTBOUND_PORT]!['request']!(input as never)
}

describe('the outbound port against a service on this machine', () => {
  it('sends to a declared host, the credential in its header over the code header of that name', async () => {
    const request = portOf()
    const answer = await request({
      method: 'POST',
      host,
      path: '/items?x=1',
      headers: { 'X-Api-Key': 'from-the-code', accept: 'text/plain' },
      body: 'one',
      credential: 'token',
    })
    expect(answer).toEqual({
      outcome: 'done',
      value: { status: 200, headers: expect.any(Object), body: 'got one' },
    })
    const headers = (answer as unknown as { value: { headers: Record<string, string> } }).value
      .headers
    expect(Object.keys(headers).sort()).toEqual([
      'connection',
      'content-type',
      'date',
      'keep-alive',
      'transfer-encoding',
    ])
    expect(seen.map(each => [each.method, each.url, each.headers['x-api-key'], each.body])).toEqual(
      [['POST', '/items?x=1', `Key ${SECRET}`, 'one']],
    )
    expect(JSON.stringify(answer)).not.toContain(SECRET)
  })

  it('puts a credential in the parameter it names, and tells it back to nobody', async () => {
    const outbound = {
      hosts: [host],
      credentials: [{ name: 'map', title: 'Map', query: 'key', format: '{}' }],
    }
    const request = portOf(undefined, outbound)
    const answer = await request({ method: 'GET', host, path: '/map?q=1', credential: 'map' })
    expect(seen.map(each => each.url)).toEqual([`/map?q=1&key=${SECRET}`])
    expect(answer).toMatchObject({ outcome: 'done', value: { body: 'no /map?q=1&key=***' } })
    expect(JSON.stringify(answer)).not.toContain(SECRET)
  })

  it('a host it did not declare is refused without one connection', async () => {
    const request = portOf(undefined, { hosts: ['127.0.0.1:1'] })
    expect(await request({ method: 'GET', host, path: '/' })).toEqual({
      outcome: 'refused',
      reason: `host-not-declared: ${host}`,
    })
    expect(connections).toBe(0)
    expect(seen).toEqual([])
  })

  it('a credential the tenant has not set is refused by its name, and nothing is sent', async () => {
    const request = portOf({ kind: 'missing' })
    expect(await request({ method: 'GET', host, path: '/', credential: 'token' })).toEqual({
      outcome: 'refused',
      reason: 'credential-missing: token',
    })
    expect(connections).toBe(0)
  })

  it('a credential it did not declare is refused', async () => {
    expect(await portOf()({ method: 'GET', host, path: '/', credential: 'other' })).toEqual({
      outcome: 'refused',
      reason: 'credential-not-declared: other',
    })
    expect(connections).toBe(0)
  })

  it('a redirect is answered as it is and not followed', async () => {
    const answer = await portOf()({ method: 'GET', host, path: '/moved' })
    expect(answer).toEqual({
      outcome: 'done',
      value: {
        status: 302,
        headers: expect.objectContaining({ location: 'http://127.0.0.1:1/elsewhere' }),
        body: '',
      },
    })
    expect(seen.map(each => each.url)).toEqual(['/moved'])
  })

  it('a body over the limit is refused', async () =>
    expect(await portOf()({ method: 'GET', host, path: '/big' })).toEqual({
      outcome: 'refused',
      reason: 'body-too-large: the response body is over 64 bytes',
    }))

  it('a request whose time runs out is unknown, and it reached the other end once', async () => {
    expect(await portOf()({ method: 'GET', host, path: '/slow' })).toEqual({ outcome: 'unknown' })
    await new Promise(resolve => setTimeout(resolve, 400))
    expect(seen.map(each => each.url)).toEqual(['/slow'])
  })

  it('a connection that fails is refused with its code alone', async () => {
    const closed = createServer()
    await new Promise<void>(resolve => closed.listen(0, '127.0.0.1', resolve))
    const shut = `127.0.0.1:${String((closed.address() as AddressInfo).port)}`
    await new Promise(resolve => closed.close(resolve))
    const request = portOf(undefined, { hosts: [shut], credentials: [CREDENTIAL] })
    expect(await request({ method: 'GET', host: shut, path: '/', credential: 'token' })).toEqual({
      outcome: 'refused',
      reason: 'network: ECONNREFUSED',
    })
  })
})
