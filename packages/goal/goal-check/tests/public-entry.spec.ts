import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/goal-check')

it('the public entry exports the check, its two members and its owner name', () => {
  const root = rootEntry as Record<string, unknown>
  expect(Object.keys(root).sort()).toEqual([
    'GOAL_CHECK_MEMBERS',
    'GOAL_CHECK_OWNER',
    'createGoalCheck',
  ])
})
