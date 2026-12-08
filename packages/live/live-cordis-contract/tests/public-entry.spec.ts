import { expect, it } from 'vitest'

it('the root entry exports nothing: the service is on the cordis entry', async () => {
  const root = (await import('@omne-harness/live-cordis-contract')) as Record<string, unknown>
  expect(Object.keys(root)).toEqual([])
})
