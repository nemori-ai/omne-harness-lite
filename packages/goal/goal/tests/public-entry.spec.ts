import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal')
const testingEntry = await import('@omne-harness/goal/testing')

it('the public entries export the registry, its ports and the test doubles', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'addressOf',
    'ask',
    'callRef',
    'callsMeant',
    'changedIn',
    'clearClosure',
    'closureOf',
    'commitGoal',
    'createGoals',
    'decideCommand',
    'decideWrite',
    'describeProposal',
    'digestOf',
    'headOf',
    'proposedBody',
    'readCallRef',
    'settlesDebt',
    'withClosure',
  ])
  const testing = testingEntry as Record<string, unknown>
  expect(Object.keys(testing)).toContain('storeConformance')
})
