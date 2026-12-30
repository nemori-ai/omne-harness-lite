import { expect, it } from 'vitest'
import { DEFAULT_GOAL_LIMITS } from '@omne-harness/goal-contract'
import {
  createGoalLocalApplication,
  GoalPolicyError,
  goalPolicySchema,
} from '@omne-harness/goal-local'

it('how often it looks is asked for, and bounded', () => {
  expect(goalPolicySchema.safeParse({ reconcileIntervalMs: 1000 }).success).toBe(true)
  for (const policy of [{}, { reconcileIntervalMs: 999 }, { reconcileIntervalMs: 1000, more: 1 }])
    expect(goalPolicySchema.safeParse(policy).success).toBe(false)
})

it('a deployment replaces each number of how a goal is kept going on its own, and the rest stays as it ships', () => {
  const limitsOf = (limits?: object) =>
    goalPolicySchema.parse({ reconcileIntervalMs: 1000, ...(limits && { limits }) }).limits
  expect(limitsOf()).toEqual(DEFAULT_GOAL_LIMITS)
  for (const one of [
    { stall: 4 },
    { againAfterMs: [5, 50] },
    { againAfterMs: [] },
    { askAgain: 0 },
  ])
    expect(limitsOf(one)).toEqual({ ...DEFAULT_GOAL_LIMITS, ...one })
  for (const limits of [{ stall: 0 }, { againAfterMs: [-1] }, { askAgain: 1.5 }, { stalls: 4 }])
    expect(goalPolicySchema.safeParse({ reconcileIntervalMs: 1000, limits }).success).toBe(false)
})

it('a policy that does not stand says which value, before anything is opened', async () => {
  const options = { policy: { reconcileIntervalMs: 5 } } as never
  const refused = createGoalLocalApplication(options)
  await expect(refused).rejects.toBeInstanceOf(GoalPolicyError)
  await expect(refused).rejects.toThrow(
    'The goal policy is missing or invalid: reconcileIntervalMs',
  )
})
