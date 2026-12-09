import { expect, it } from 'vitest'

it('the root entry exports only the live/v1 contract', async () => {
  const root = (await import('@omne-harness/live-protocol')) as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['liveProtocol'])
})
