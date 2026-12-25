import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/usage-protocol')

it('the root entry exports only the usage/v1 contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['usageProtocol'])
})
