import { expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { createWebAccess } from '@omne-harness/tool-host-local/web'

it('passes the original input and cancellation signal to the selected search binding', async () => {
  const result = succeed([{ title: 'selected', url: 'https://example.test/', excerpt: 'source' }])
  const search = vi.fn(async () => result)
  const web = createWebAccess({
    search,
    fetch: { maxRedirects: 5, timeoutMs: 3000, maxBodyBytes: 1000 },
  })
  const input = { query: 'query', limit: 1 }
  const signal = new AbortController().signal
  expect(await web.search(input, signal)).toBe(result)
  expect(search).toHaveBeenCalledExactlyOnceWith(input, signal)
})
it('preserves failure and unknown outcomes without retrying or selecting a fallback', async () => {
  for (const failure of [
    { kind: 'unconfigured' },
    { kind: 'unknown', diagnostic: 'original operation uncertain' },
  ] as const) {
    const result = fail(failure)
    const search = vi.fn(async () => result)
    const web = createWebAccess({
      search,
      fetch: { maxRedirects: 0, timeoutMs: 1000, maxBodyBytes: 1000 },
    })
    expect(await web.search({ query: 'query', limit: 1 }, new AbortController().signal)).toBe(
      result,
    )
    expect(search).toHaveBeenCalledTimes(1)
  }
})
