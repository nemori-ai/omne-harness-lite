import { expect, it } from 'vitest'

it('the public entries export the registry, its ports and the test doubles', async () => {
  const root = (await import('@omne-harness/goal')) as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual(
    ['ask', 'changedIn', 'clearClosure', 'closureOf', 'commitGoal', 'createGoals'].concat([
      'decideCommand',
      'decideWrite',
      'describeProposal',
      'digestOf',
      'proposedBody',
      'settlesDebt',
      'withClosure',
    ]),
  )
  const testing = (await import('@omne-harness/goal/testing')) as Record<string, unknown>
  expect(Object.keys(testing)).toContain('storeConformance')
})
