import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-protocol')

it('the root entry exports only the goal/v1 contract', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root)).toEqual(['goalProtocol'])
})
