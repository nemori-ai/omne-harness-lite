import { describe, expect, it } from 'vitest'
import { deepseekSearchCodec } from '../../src/web/deepseek-codec.ts'
import { jinaSearchCodec } from '../../src/web/jina-codec.ts'
import { kimiBasicSearchCodec, kimiProSearchCodec } from '../../src/web/kimi-codec.ts'
const input = { query: 'release site:example.com', limit: 2 }
describe('native direct search codecs', () => {
  it('retains DeepSeek syntax, enforces Unicode limits and includes only selected context', () => {
    const result = deepseekSearchCodec.encode(input, {
      need_content: true,
      localization: '127.0.0.1',
    })
    expect('ok' in result && JSON.parse(result.ok.body ?? '')).toEqual({
      query: input.query,
      count: 2,
      need_content: true,
      localization: '127.0.0.1',
    })
    expect(deepseekSearchCodec.encode({ query: '😀'.repeat(129), limit: 1 }, {})).toHaveProperty(
      'failure',
    )
    expect(deepseekSearchCodec.encode({ query: '😀'.repeat(128), limit: 1 }, {})).toHaveProperty(
      'ok',
    )
    expect(deepseekSearchCodec.encode({ ...input, limit: 51 }, {})).toHaveProperty('failure')
    const value = {
      results: [
        {
          title: 'A',
          url: 'https://example.com/a',
          summary: 'summary',
          content: 'body',
          date: '2026-06-01T00:00:00Z',
        },
      ],
    }
    expect(deepseekSearchCodec.decode(value, input, {})).toHaveProperty('ok.0.excerpt', 'summary')
    expect(deepseekSearchCodec.decode(value, input, { need_content: true })).toHaveProperty(
      'ok.0.excerpt',
      'body',
    )
  })
  it('encodes Jina content selection and output bound without unsupported token budget', () => {
    const result = jinaSearchCodec.encode(input, {
      respondWith: 'content',
      maxTokens: 1000,
      site: ['example.com'],
    })
    expect('ok' in result && JSON.parse(result.ok.body ?? '')).toEqual({
      q: input.query,
      num: 2,
      provider: 'google',
      respondWith: 'content',
      maxTokens: 1000,
      site: ['example.com'],
    })
    expect(jinaSearchCodec.acceptsConfiguration({ tokenBudget: 1000 })).toBe(false)
    expect(jinaSearchCodec.encode({ ...input, limit: 21 }, {})).toHaveProperty('failure')
    expect(
      jinaSearchCodec.decode(
        {
          code: 200,
          data: [{ url: 'https://example.com/a', description: 'SERP', content: 'body' }],
        },
        input,
        {},
      ),
    ).toHaveProperty('ok.0.excerpt', 'SERP')
  })
  it('asks Jina for the provider the configuration names, Google when it names none', () => {
    const sent = (configuration: unknown) => {
      const result = jinaSearchCodec.encode(input, configuration)
      return 'ok' in result ? JSON.parse(result.ok.body ?? '').provider : result
    }
    expect(sent({})).toBe('google')
    expect(sent({ provider: 'reader' })).toBe('reader')
    expect(sent({ provider: 'bing' })).toBe('bing')
    expect(jinaSearchCodec.acceptsConfiguration({ provider: 'yahoo' })).toBe(false)
  })
  it('refuses an answer of Jina that carries the redirects of Google in place of the sources', () => {
    const answered = (url: string) =>
      jinaSearchCodec.decode({ code: 200, data: [{ url }] }, input, { provider: 'google' })
    expect(answered('https://www.google.com/goto?url=CAES')).toHaveProperty('failure')
    expect(answered('https://google.co.jp/url?q=https://a.test')).toHaveProperty('failure')
    expect(answered('https://scholar.google.com/citations?user=a')).toHaveProperty('ok')
    expect(answered('https://example.com/goto')).toHaveProperty('ok')
  })
  it('answers the Jina no-results reply as confirmed zero hits and leaves every other reply alone', () => {
    const noResults = {
      data: null,
      code: 422,
      name: 'AssertionFailureError',
      status: 42206,
      message: 'No search results available for query site:example.com release',
    }
    const answer = jinaSearchCodec.decodeStatus
    expect(answer?.(422, noResults, input, {})).toEqual({ ok: [] })
    expect(answer?.(404, noResults, input, {})).toBeUndefined()
    expect(answer?.(422, { ...noResults, status: 42201 }, input, {})).toBeUndefined()
    expect(answer?.(422, { ...noResults, message: 'Invalid query' }, input, {})).toBeUndefined()
    expect(answer?.(422, 'No search results available', input, {})).toBeUndefined()
  })
  it('separates Kimi modes and ranks native chunks within each page', () => {
    expect(kimiBasicSearchCodec.acceptsConfiguration({ sites: ['example.com'] })).toBe(false)
    expect(kimiProSearchCodec.acceptsConfiguration({ include_content: true })).toBe(false)
    expect(kimiProSearchCodec.acceptsConfiguration({ time_window: { start: '2026-02-31' } })).toBe(
      false,
    )
    expect(
      kimiProSearchCodec.acceptsConfiguration({ time_window: { start: '2026-06', end: '2026' } }),
    ).toBe(false)
    const config = { sites: ['example.com'], time_window: { start: '2026', end: '2026-06' } }
    const encoded = kimiProSearchCodec.encode(input, config)
    expect('ok' in encoded && JSON.parse(encoded.ok.body ?? '')).toEqual({
      sites: ['example.com'],
      time_window: config.time_window,
      text_query: input.query,
      limit: 2,
    })
    expect(
      kimiProSearchCodec.decode(
        {
          search_results: [
            {
              url: 'https://example.com/a',
              chunks: [
                { text: 'less', score: 0.1 },
                { text: 'best', score: 0.9 },
              ],
            },
          ],
        },
        input,
        config,
      ),
    ).toHaveProperty('ok.0.excerpt', 'best less')
    expect(
      kimiProSearchCodec.decode(
        { search_results: [{ url: 'https://example.com/a' }] },
        input,
        config,
      ),
    ).toHaveProperty('failure')
  })
  it('rejects malformed Kimi dates without throwing and honors native authority labels', () => {
    for (const value of ['garbage', '', '2026-99', null, 42, '2026-02-31']) {
      expect(() =>
        kimiProSearchCodec.acceptsConfiguration({ time_window: { start: value } }),
      ).not.toThrow()
      expect(kimiProSearchCodec.acceptsConfiguration({ time_window: { start: value } })).toBe(false)
    }
    expect(kimiProSearchCodec.acceptsConfiguration(null)).toBe(false)
    const value = {
      search_results: [
        { url: 'https://example.com/low', authority: 'B', chunks: [] },
        {
          url: 'https://example.com/high',
          authority: 'S',
          chunks: [{ text: 'real passage', score: 1 }],
        },
      ],
    }
    expect(kimiProSearchCodec.decode(value, input, { allowedAuthorities: ['S'] })).toEqual({
      ok: [{ url: 'https://example.com/high', title: '', excerpt: 'real passage' }],
    })
    expect(kimiBasicSearchCodec.encode({ ...input, limit: 0 }, {})).toHaveProperty('failure')
    expect(kimiProSearchCodec.acceptsConfiguration({ sites: ['bad site'] })).toBe(false)
    expect(kimiProSearchCodec.acceptsConfiguration({ sites: Array(6).fill('example.com') })).toBe(
      false,
    )
  })
  it('rejects ignored Jina extraction options and fixed DeepSeek original-question data', () => {
    expect(jinaSearchCodec.acceptsConfiguration({ maxTokens: 1000 })).toBe(false)
    expect(jinaSearchCodec.acceptsConfiguration({ timeout: 10 })).toBe(false)
    expect(jinaSearchCodec.acceptsConfiguration({ respondWith: 'content', maxTokens: 1000 })).toBe(
      true,
    )
    expect(deepseekSearchCodec.acceptsConfiguration({ ori_question: 'static asset data' })).toBe(
      false,
    )
  })
  for (const [name, codec, empty] of [
    ['DeepSeek', deepseekSearchCodec, { results: [] }],
    ['Jina', jinaSearchCodec, { code: 200, data: [] }],
    ['Kimi Basic', kimiBasicSearchCodec, { search_results: [] }],
    ['Kimi Pro', kimiProSearchCodec, { search_results: [] }],
  ] as const)
    it(`${name} distinguishes empty results and protocol errors`, () => {
      expect(codec.decode(empty, input, {})).toEqual({ ok: [] })
      expect(codec.decode({}, input, {})).toHaveProperty('failure')
      expect(codec.decode({ ...empty, error: { message: 'failed' } }, input, {})).toHaveProperty(
        'failure',
      )
      expect(codec.acceptsConfiguration({ authorization: 'forbidden' })).toBe(false)
    })
})
