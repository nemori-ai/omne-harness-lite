import { createServer } from 'node:https'
import { createMemoryToolLedgerStore } from '@omne-harness/tool/testing'
import { callAccess } from '../coordinator-values.ts'
import { testTlsIdentity } from './tls-fixture.ts'
import { afterAll, beforeAll, expect, it } from 'vitest'
import {
  executeBoundWebSearch,
  searchTargetFingerprint,
  executeWebSearch,
  exaSearchCodec,
  jinaSearchCodec,
  searxngSearchCodec,
} from '../../src/web.ts'
import { startWebFixture, type WebFixture } from './fixture.ts'
let server: WebFixture
beforeAll(async () => {
  server = await startWebFixture()
})
afterAll(async () => {
  await server.close()
})
const input = { query: 'site:example.org hello', limit: 1 }
const signal = () => new AbortController().signal
const options = () => ({
  destination: new URL(server.url('/exa')),
  timeoutMs: 2000,
  allowInsecureHttp: true,
})
it('uses fixed endpoint and native SearXNG form parameters, retaining order and limiting hits', async () => {
  server.exa.answer = {
    status: 200,
    body: JSON.stringify({
      results: [
        { url: 'https://b.test', title: 'B', content: 'first' },
        { url: 'https://a.test', title: 'A' },
      ],
    }),
  }
  const result = await executeWebSearch(
    {
      ...options(),
      codec: searxngSearchCodec,
      configuration: {
        engines: ['google', 'bing'],
        categories: ['general'],
        language: 'zh-CN',
        timeRange: 'month',
        safeSearch: 2,
      },
    },
    input,
    signal(),
  )
  expect(result).toEqual({ ok: [{ url: 'https://b.test/', title: 'B', excerpt: 'first' }] })
  expect(server.seen.at(-1)?.path).toBe('/exa')
  expect(Object.fromEntries(new URLSearchParams(server.seen.at(-1)?.body))).toEqual({
    q: input.query,
    format: 'json',
    engines: 'google,bing',
    categories: 'general',
    language: 'zh-CN',
    time_range: 'month',
    safesearch: '2',
  })
})

it('awaits async encode and decode functions from guest search codecs', async () => {
  server.exa.answer = {
    status: 200,
    body: JSON.stringify({ items: [{ title: 'Async Hit', url: 'https://async.test' }] }),
  }
  const result = await executeWebSearch(
    {
      ...options(),
      codec: {
        acceptsConfiguration: async () => true,
        encode: async given => ({ ok: { method: 'GET', headers: {}, query: { q: given.query } } }),
        decode: async value => ({
          ok: ((value as { items: { title: string; url: string }[] }).items ?? []).map(each => ({
            ...each,
            excerpt: 'ok',
          })),
        }),
      },
      configuration: {},
    },
    input,
    signal(),
  )
  expect(result).toEqual({
    ok: [{ title: 'Async Hit', url: 'https://async.test/', excerpt: 'ok' }],
  })
})
it('maps Exa deep options and rejects unsupported lite combinations before sending', async () => {
  server.exa.answer = { status: 200, body: JSON.stringify({ results: [] }) }
  const configuration = {
    type: 'deep',
    highlightChars: 120,
    additionalQueries: ['other'],
    includeDomains: ['example.org'],
    startPublishedDate: '2025-01-01T00:00:00Z',
  }
  expect(
    await executeWebSearch({ ...options(), codec: exaSearchCodec, configuration }, input, signal()),
  ).toEqual({ ok: [] })
  expect(JSON.parse(server.seen.at(-1)?.body ?? '')).toMatchObject({
    type: 'deep',
    additionalQueries: ['other'],
    contents: { highlights: { maxCharacters: 120 } },
  })
  const before = server.seen.length
  expect(
    await executeWebSearch(
      { ...options(), codec: exaSearchCodec, configuration: { ...configuration, type: 'lite' } },
      input,
      signal(),
    ),
  ).toMatchObject({
    failure: {
      kind: 'unavailable',
      diagnostic: expect.stringContaining('additionalQueries requires deep search'),
    },
  })
  expect(server.seen.length).toBe(before)
})
it('never forwards secrets over plaintext HTTP', async () => {
  const before = server.seen.length
  expect(
    await executeWebSearch(
      {
        ...options(),
        codec: exaSearchCodec,
        configuration: {},
        credential: { header: 'x-api-key', value: 'secret-marker' },
      },
      input,
      signal(),
    ),
  ).toMatchObject({ failure: { kind: 'misconfigured' } })
  expect(server.seen.length).toBe(before)
})
it('does not follow redirects or turn partial upstream failure into empty success', async () => {
  const other = await startWebFixture()
  try {
    server.exa.answer = { status: 307, body: '', location: other.url('/exa') }
    expect(
      await executeWebSearch(
        { ...options(), codec: searxngSearchCodec, configuration: {} },
        input,
        signal(),
      ),
    ).toEqual({ failure: { kind: 'upstream', status: 307 } })
    expect(other.seen).toHaveLength(0)
    server.exa.answer = {
      status: 200,
      body: JSON.stringify({ results: [], unresponsive_engines: [['google', 'timeout']] }),
    }
    expect(
      await executeWebSearch(
        { ...options(), codec: searxngSearchCodec, configuration: {} },
        input,
        signal(),
      ),
    ).toMatchObject({ failure: { kind: 'unavailable' } })
  } finally {
    await other.close()
  }
})
it.each([
  [429, 'application/json', '{"results":[]}', 'rate-limited'],
  [403, 'text/html', '<html>JSON disabled</html>', 'upstream'],
  [200, 'text/html', '<html>JSON disabled</html>', 'unavailable'],
  [200, 'application/json', '{bad', 'unavailable'],
  [200, 'application/json', '{"results":[{"url":"javascript:bad"}]}', 'unavailable'],
] as const)(
  'preserves HTTP/JSON/source failure for status %s type %s',
  async (status, contentType, body, kind) => {
    server.exa.answer = { status, contentType, body }
    expect(
      await executeWebSearch(
        { ...options(), codec: searxngSearchCodec, configuration: {} },
        input,
        signal(),
      ),
    ).toMatchObject({ failure: { kind } })
  },
)
it.each([
  [
    422,
    'application/json',
    { code: 422, status: 42206, message: 'No search results available for query x' },
    { ok: [] },
  ],
  [
    422,
    'application/json',
    { code: 422, status: 42206, message: 'Invalid query' },
    { failure: { kind: 'upstream', status: 422 } },
  ],
  [
    422,
    'text/plain',
    'No search results available',
    { failure: { kind: 'upstream', status: 422 } },
  ],
  [
    500,
    'application/json',
    { code: 422, status: 42206, message: 'No search results available' },
    { failure: { kind: 'upstream', status: 500 } },
  ],
  [429, 'application/json', { code: 429 }, { failure: { kind: 'rate-limited' } }],
])(
  'lets the codec answer only the replies it documents: status %s %s',
  async (status, contentType, body, expected) => {
    server.exa.answer = {
      status,
      contentType,
      body: typeof body === 'string' ? body : JSON.stringify(body),
    }
    const result = await executeWebSearch(
      { ...options(), codec: jinaSearchCodec, configuration: {} },
      input,
      signal(),
    )
    expect(result).toEqual(expected)
  },
)
it('bounds request and response before/while reading and never retries an unknown result', async () => {
  const before = server.seen.length
  expect(
    await executeWebSearch(
      { ...options(), codec: searxngSearchCodec, configuration: {} },
      { ...input, query: 'q'.repeat(20_000) },
      signal(),
    ),
  ).toMatchObject({ failure: { kind: 'unavailable' } })
  expect(server.seen.length).toBe(before)
  server.exa.answer = {
    status: 200,
    body: JSON.stringify({ results: [], padding: 'x'.repeat(1000) }),
  }
  expect(
    await executeWebSearch(
      { ...options(), maxResponseBytes: 100, codec: searxngSearchCodec, configuration: {} },
      input,
      signal(),
    ),
  ).toEqual({ failure: { kind: 'too-large' } })
  const beforeSilent = server.seen.length
  const cancellation = new AbortController()
  const pending = executeWebSearch(
    {
      ...options(),
      destination: new URL(server.url('/silent')),
      timeoutMs: 5000,
      codec: searxngSearchCodec,
      configuration: {},
    },
    input,
    cancellation.signal,
  )
  try {
    await expect.poll(() => server.seen.length - beforeSilent).toBe(1)
  } finally {
    cancellation.abort()
  }
  expect(await pending).toMatchObject({ failure: { kind: 'unknown' } })
  expect(server.seen.length - beforeSilent).toBe(1)
})
it('rejects codec attempts to inject authentication or send a second route', async () => {
  const before = server.seen.length
  const codec = {
    ...searxngSearchCodec,
    encode: () => ({ ok: { method: 'POST' as const, headers: { authorization: 'untrusted' } } }),
  }
  expect(
    await executeWebSearch({ ...options(), codec, configuration: {} }, input, signal()),
  ).toMatchObject({ failure: { kind: 'misconfigured' } })
  expect(server.seen.length).toBe(before)
})

it('sends a credential only to its trusted TLS endpoint and does not leak it on redirect', async () => {
  const { cert: testTlsCertificate, key: testTlsKey } = testTlsIdentity()
  const received: Array<{ key: string | string[] | undefined; body: string }> = []
  const other = await startWebFixture()
  const tls = createServer({ key: testTlsKey, cert: testTlsCertificate }, (request, response) => {
    let body = ''
    request.setEncoding('utf8')
    request.on('data', (part: string) => {
      body += part
    })
    request.on('end', () => {
      received.push({ key: request.headers['x-api-key'], body })
      response.writeHead(307, { location: other.url('/exa') })
      response.end()
    })
  })
  await new Promise<void>(resolve => tls.listen(0, '127.0.0.1', resolve))
  try {
    const address = tls.address()
    if (!address || typeof address === 'string') throw new Error('no listener')
    const transport = {
      codec: exaSearchCodec,
      configuration: { type: 'lite' },
      destination: new URL(`https://127.0.0.1:${String(address.port)}/search`),
      credential: { header: 'x-api-key', value: 'test-secret-marker' },
      timeoutMs: 2000,
      certificateAuthority: testTlsCertificate,
    }
    const released = searchTargetFingerprint(
      'tls-test',
      transport.destination,
      transport.configuration,
      input,
    )
    const result = await executeBoundWebSearch(
      {
        store: createMemoryToolLedgerStore(),
        call: callAccess('tls-test'),
        released,
        basis: 'tls-test',
        requested: input,
        currentTarget: async () => released,
        synchronize: async () => {
          transport.credential.value = 'replacement-key'
          return true
        },
      },
      transport,
      input,
      signal(),
    )
    expect(result).toEqual({ failure: { kind: 'upstream', status: 307 } })
    expect(received).toHaveLength(1)
    expect(received[0]?.key).toBe('test-secret-marker')
    expect(received[0]?.body).not.toContain('test-secret-marker')
    expect(other.seen).toHaveLength(0)
    expect(JSON.stringify(result)).not.toContain('test-secret-marker')
  } finally {
    tls.closeAllConnections()
    await new Promise<void>(resolve => tls.close(() => resolve()))
    await other.close()
  }
})

it('takes Exa excerpts from highlights and keeps native order, source URLs and optional publication time', async () => {
  server.exa.answer = {
    status: 200,
    body: JSON.stringify({
      results: [
        {
          title: 'B',
          url: 'https://b.test/page',
          publishedDate: '2026-12-01',
          highlights: ['first  relevant', 'passage'],
          text: 'not selected',
        },
        { title: null, url: 'https://a.test/page', highlights: [] },
        { title: 'extra', url: 'https://extra.test/' },
      ],
    }),
  }
  const answer = await executeWebSearch(
    { ...options(), codec: exaSearchCodec, configuration: { type: 'auto', highlightChars: 10 } },
    { query: 'q', limit: 2 },
    signal(),
  )
  expect(answer).toEqual({
    ok: [
      { title: 'B', url: 'https://b.test/page', publishedAt: '2026-12-01', excerpt: 'first rele…' },
      { title: '', url: 'https://a.test/page', excerpt: '' },
    ],
  })
})

it('rejects oversized encoded URLs/bodies and routes outside the fixed destination before HTTP', async () => {
  const before = server.seen.length
  for (const request of [
    { method: 'POST' as const, headers: {}, body: 'x'.repeat(128 * 1024 + 1) },
    { method: 'GET' as const, headers: {}, query: { q: 'x'.repeat(8192) } },
  ]) {
    const codec = { ...searxngSearchCodec, encode: () => ({ ok: request }) }
    expect(
      await executeWebSearch({ ...options(), codec, configuration: {} }, input, signal()),
    ).toMatchObject({ failure: { kind: 'too-large' } })
  }
  const route = {
    ...searxngSearchCodec,
    encode: () => ({ ok: { method: 'POST' as const, headers: {}, path: '/another-recipient' } }),
  }
  expect(
    await executeWebSearch({ ...options(), codec: route, configuration: {} }, input, signal()),
  ).toMatchObject({ failure: { kind: 'unavailable' } })
  expect(server.seen.length).toBe(before)
})
