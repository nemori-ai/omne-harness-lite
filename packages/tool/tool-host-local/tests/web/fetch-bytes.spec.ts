import { createHash } from 'node:crypto'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fetchBytes, type WebFetchOptions } from '@omne-harness/tool-host-local/web'
import { BINARY, HTML_PAGE, startWebFixture, type WebFixture } from './fixture.ts'

let fixture: WebFixture
beforeAll(async () => {
  fixture = await startWebFixture()
})
afterAll(async () => {
  await fixture.close()
})

const never = () => new AbortController().signal
const LIMITS: WebFetchOptions = { maxRedirects: 5, timeoutMs: 5000, maxBodyBytes: 4096 }
const digest = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')

async function bytesOf(path: string, overrides: Partial<WebFetchOptions> = {}) {
  const answer = await fetchBytes({ url: fixture.url(path) }, { ...LIMITS, ...overrides }, never())
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}
async function failure(url: string, overrides: Partial<WebFetchOptions> = {}) {
  const answer = await fetchBytes({ url }, { ...LIMITS, ...overrides }, never())
  if ('ok' in answer) throw new Error(`expected a failure, got ${answer.ok.bytes.byteLength} bytes`)
  return answer.failure
}

describe('Web fetch of bytes: the whole body of any media type', () => {
  it('reads a body of several MB whole, past maxBodyBytes, with its media type', async () => {
    const got = await bytesOf('/binary')
    expect(got.bytes.byteLength).toBe(BINARY.length)
    expect(BINARY.length).toBeGreaterThan(3 * 1024 * 1024)
    expect(digest(got.bytes)).toBe(digest(BINARY))
    expect([got.finalUrl, got.mediaType]).toEqual([
      fixture.url('/binary'),
      'application/octet-stream',
    ])
  })

  it('takes what fetch calls not-text, and an untyped body is octet-stream', async () => {
    expect(await bytesOf('/png')).toEqual({
      finalUrl: fixture.url('/png'),
      mediaType: 'image/png',
      bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
    })
    const untyped = await bytesOf('/no-type')
    expect([untyped.mediaType, Buffer.from(untyped.bytes).toString()]).toEqual([
      'application/octet-stream',
      'untyped',
    ])
  })

  it('gives text as its bytes: HTML is not turned into Markdown, a charset is not decoded', async () => {
    const page = await bytesOf('/html')
    expect([page.mediaType, Buffer.from(page.bytes).toString('utf8')]).toEqual([
      'text/html',
      HTML_PAGE,
    ])
    expect(Array.from((await bytesOf('/latin1')).bytes)).toEqual([0x63, 0x61, 0x66, 0xe9])
  })

  it('counts a compressed body after it is decompressed, and does not cut it', async () => {
    const bomb = await bytesOf('/bomb')
    expect(bomb.bytes.byteLength).toBe(8 * 1024 * 1024)
    expect(bomb.bytes.every(byte => byte === 0x61)).toBe(true)
  })
})

describe('Web fetch of bytes: the same addresses, redirects, time and refusals as fetch', () => {
  it('refuses ftp, credentials and malformed URLs as invalid-url without a request', async () => {
    const before = fixture.seen.length
    for (const url of ['ftp://files.test/x', 'http://user:pw@127.0.0.1/', 'not a url', ''])
      expect(await failure(url)).toEqual({ kind: 'invalid-url' })
    expect(fixture.seen.length).toBe(before)
  })

  it('follows up to maxRedirects hops; one more is redirect-limit; a non-http target is bad-redirect', async () => {
    const landed = await bytesOf('/redirect/5')
    expect([landed.finalUrl, Buffer.from(landed.bytes).toString()]).toEqual([
      fixture.url('/redirect/0'),
      'landed',
    ])
    expect(await failure(fixture.url('/redirect/6'))).toEqual({ kind: 'redirect-limit' })
    expect(await failure(fixture.url('/to-ftp'))).toEqual({
      kind: 'bad-redirect',
      to: 'ftp://files.test/x',
    })
    expect(await failure(fixture.url('/no-location'))).toEqual({ kind: 'upstream', status: 302 })
  })

  it('an HTTP error status is upstream; silence is timeout; a refused connection is network', async () => {
    expect(await failure(fixture.url('/missing'))).toEqual({ kind: 'upstream', status: 404 })
    expect(await failure(fixture.url('/silent'), { timeoutMs: 700 })).toEqual({ kind: 'timeout' })
    expect(await failure(fixture.url('/dribble'), { timeoutMs: 700 })).toEqual({ kind: 'timeout' })
    const closed = `http://127.0.0.1:${String(fixture.closedPort)}/x`
    expect(await failure(closed)).toEqual({ kind: 'network', diagnostic: 'ECONNREFUSED' })
  })

  it('sends GET only, asks for any type, and sends no cookie or authorization', async () => {
    const before = fixture.seen.length
    await bytesOf('/redirect/1')
    const requests = fixture.seen.slice(before)
    expect(requests.map(request => [request.method, request.body])).toEqual([
      ['GET', ''],
      ['GET', ''],
    ])
    for (const { headers } of requests) {
      expect([headers['accept'], headers['user-agent']]).toEqual(['*/*', 'omne-harness-web/0.0.0'])
      expect([headers['cookie'], headers['authorization']]).toEqual([undefined, undefined])
    }
  })

  it('a cancelled call is a network failure', async () => {
    const controller = new AbortController()
    const pending = fetchBytes(
      { url: fixture.url('/dribble') },
      { ...LIMITS, timeoutMs: 10_000 },
      controller.signal,
    )
    setTimeout(() => controller.abort(new Error('caller stopped')), 300)
    expect(await pending).toEqual({
      failure: { kind: 'network', diagnostic: 'cancelled by the caller' },
    })
  })
})
