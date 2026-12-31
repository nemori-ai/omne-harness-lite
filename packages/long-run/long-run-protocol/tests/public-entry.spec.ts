import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/long-run-protocol')

it('the root entry exports only the long-run/v1 contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['longRunProtocol'])
})
