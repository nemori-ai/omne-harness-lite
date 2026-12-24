// @module-tag slow — starts an openssl child process and a real local HTTPS server.
import { gunzipSync } from 'node:zlib'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { network } from './support/exchange.ts'
import { createCertificate, startHttpsServer, type Certificate } from './support/https-server.ts'
import { LIMITS, sseBody } from './support/test-family.ts'
import { collect, transportOver } from './support/transport.ts'

let certificate: Certificate
beforeAll(() => {
  certificate = createCertificate()
})
afterAll(() => certificate.dispose())

const STOP = JSON.stringify({ kind: 'stop' })

/** What the endpoint received for one request, with the limits and the encoding it was sent under. */
async function received(requestEncoding: 'gzip' | undefined, limits = LIMITS, padding = 0) {
  const server = await startHttpsServer(certificate, res => {
    res.writeHead(200, { 'content-type': 'text/event-stream' })
    res.end(sseBody(STOP))
  })
  const resources = network(server.ca, { maxConnections: 1 })
  const transport = transportOver(resources, {
    url: new URL('/v1/chat', server.url).href,
    limits,
    ...(requestEncoding === undefined ? {} : { requestEncoding }),
  })
  transport.probe.padding = padding
  try {
    await collect((await transport.materialize()).start(new AbortController().signal))
    const [request] = server.requests
    if (request === undefined) throw new Error('nothing reached the endpoint')
    return request
  } finally {
    await transport.close()
    await resources.close()
    await server.close()
  }
}

describe('a request body on its way to an endpoint', () => {
  it('goes compressed to an endpoint that takes gzip, and is the same body once it is opened', async () => {
    const plain = await received(undefined)
    const packed = await received('gzip')
    expect(plain.headers['content-encoding']).toBeUndefined()
    expect(packed.headers['content-encoding']).toBe('gzip')
    expect(Buffer.from(gunzipSync(packed.body)).equals(Buffer.from(plain.body))).toBe(true)
  })

  // The gateway refuses a compressed body over 8 MiB as written with 413, and takes the plain one.
  it('goes compressed up to 8 MiB as written, and plain above it', async () => {
    const MIB_8 = 8 * 1024 * 1024
    const frame = (await received(undefined, LIMITS, 1)).body.byteLength - 1
    const last = await received('gzip', LIMITS, MIB_8 - frame)
    expect(last.headers['content-encoding']).toBe('gzip')
    expect(gunzipSync(last.body).byteLength).toBe(MIB_8)
    const over = await received('gzip', LIMITS, MIB_8 - frame + 1)
    expect(over.headers['content-encoding']).toBeUndefined()
    expect(over.body.byteLength).toBe(MIB_8 + 1)
  })

  it('is judged against the request limit as written, not as compressed', async () => {
    const plain = await received(undefined)
    // A body this small grows when compressed: a limit of its own size lets it go only if the
    // limit reads the body as written.
    const packed = await received('gzip', { ...LIMITS, maxRequestBytes: plain.body.byteLength })
    expect(packed.body.byteLength).toBeGreaterThan(plain.body.byteLength)
    expect(Buffer.from(gunzipSync(packed.body)).equals(Buffer.from(plain.body))).toBe(true)
  })
})
