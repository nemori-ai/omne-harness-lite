import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/retry')

it('the public entry exports the policy parser and the decision only', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(['decideRetry', 'parseRetryPolicy'])
})
