import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { WEB_PORT, webPortEntry } from '../../../src/rows/tool-bindings/web-port.ts'

const LIMITS = { maxRedirects: 2, timeoutMs: 5000, maxBodyBytes: 65_536 }
/** Several MB that differ from place to place: far past maxBodyBytes. */
const ARCHIVE = Buffer.alloc(3 * 1024 * 1024 + 5)
for (let index = 0, state = 11; index < ARCHIVE.length; index += 1) {
  state = (Math.imul(state, 1_103_515_245) + 12_345) | 0
  ARCHIVE[index] = (state >>> 16) & 0xff
}
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

let server: Server
let origin = ''

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/text') {
      response.writeHead(200, { 'content-type': 'text/plain; charset=utf-8' })
      return response.end('sunny in Oslo')
    }
    if (request.url === '/page') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      return response.end('<html><body><h1>Forecast</h1><p>Sunny</p></body></html>')
    }
    if (request.url === '/archive') {
      response.writeHead(200, { 'content-type': 'application/zip' })
      return response.end(ARCHIVE)
    }
    if (request.url === '/moved') {
      response.writeHead(302, { location: '/picture' })
      return response.end()
    }
    if (request.url === '/picture') {
      response.writeHead(200, { 'content-type': 'image/png' })
      return response.end(Buffer.from([137, 80, 78, 71]))
    }
    response.writeHead(404, { 'content-type': 'text/plain' })
    response.end('no')
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`
})

afterAll(() => new Promise<void>(resolve => server.close(() => resolve())))

const port = () => {
  const entry = webPortEntry(LIMITS)
  const made = entry.item.make({
    principal: 'alice-principal',
    tenant: 'alice',
    plugin: 'notes',
  }) as {
    fetch(input: unknown): Promise<unknown>
    'fetch-bytes'(input: unknown): Promise<any>
  }
  return { entry, fetch: made.fetch, bytes: made['fetch-bytes'] }
}

describe("the web port lent to plugins' code (C23)", () => {
  it('is the item web on plugin.ports, and says what fetch and fetch-bytes take and answer as they are', () => {
    const { entry } = port()
    expect([entry.point, entry.key, Object.keys(entry.item.methods)]).toEqual([
      'plugin.ports',
      WEB_PORT,
      ['fetch', 'fetch-bytes'],
    ])
    const { fetch, 'fetch-bytes': bytes } = entry.item.methods
    for (const method of [fetch, bytes]) expect(method.takes).toContain('only GET')
    expect(fetch.answers).toContain('cut there and truncated is true')
    expect(bytes.answers).toContain('never cut')
    for (const method of [fetch, bytes]) expect(method.answers).not.toContain('too-large')
  })

  it('answers the final address, the media type, the text and whether it was cut', async () => {
    const { fetch } = port()
    expect(await fetch({ url: `${origin}/text` })).toEqual({
      outcome: 'done',
      value: {
        finalUrl: `${origin}/text`,
        mediaType: 'text/plain',
        text: 'sunny in Oslo',
        truncated: false,
      },
    })
    expect(await fetch({ url: `${origin}/page` })).toMatchObject({
      outcome: 'done',
      value: { mediaType: 'text/html', text: expect.stringContaining('Forecast') },
    })
  })

  it('refuses with the reason of Web', async () => {
    const { fetch } = port()
    expect(await fetch({ url: `${origin}/missing` })).toEqual({
      outcome: 'refused',
      reason: 'upstream',
      kind: 'upstream',
      status: 404,
    })
    expect(await fetch({ url: `${origin}/picture` })).toEqual({
      outcome: 'refused',
      reason: 'not-text',
      kind: 'not-text',
      mediaType: 'image/png',
    })
    for (const input of [{ url: 'not an address' }, { url: 'file:///etc/hosts' }, {}, null])
      expect(await fetch(input)).toMatchObject({ outcome: 'refused', reason: 'invalid-url' })
  })

  it('fetch-bytes answers the whole body in base64, past the size fetch would cut at, of any media type', async () => {
    const { bytes } = port()
    const got = await bytes({ url: `${origin}/archive` })
    expect(got).toMatchObject({
      outcome: 'done',
      value: { finalUrl: `${origin}/archive`, mediaType: 'application/zip', bytes: ARCHIVE.length },
    })
    expect(ARCHIVE.length).toBeGreaterThan(LIMITS.maxBodyBytes * 40)
    expect(sha(Buffer.from(got.value.data, 'base64'))).toBe(sha(ARCHIVE))
    expect(await bytes({ url: `${origin}/moved` })).toEqual({
      outcome: 'done',
      value: {
        finalUrl: `${origin}/picture`,
        mediaType: 'image/png',
        data: Buffer.from([137, 80, 78, 71]).toString('base64'),
        bytes: 4,
      },
    })
  })

  it('fetch-bytes refuses as fetch does', async () => {
    const { bytes } = port()
    expect(await bytes({ url: `${origin}/missing` })).toEqual({
      outcome: 'refused',
      reason: 'upstream',
      kind: 'upstream',
      status: 404,
    })
    for (const input of [{ url: 'not an address' }, { url: 'file:///etc/hosts' }, {}, null])
      expect(await bytes(input)).toMatchObject({ outcome: 'refused', reason: 'invalid-url' })
  })
})
