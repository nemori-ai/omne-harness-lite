import { DEFAULT_GOAL_LIMITS } from '@omne-harness/goal-contract'
import { z } from 'zod'

/** Every value the provider runs on. An invalid value, or none for how often it looks, refuses to load. */
export const goalPolicySchema = z.strictObject({
  /** How often every tenant is looked at for goals that still owe their session a reminder. */
  reconcileIntervalMs: z.number().int().min(1000),
  /** When a goal stops for coming no closer, how long it waits before it goes on after each interruption in a row, and how often a judging is asked again. */
  limits: z
    .strictObject({
      stall: z.number().int().positive().default(DEFAULT_GOAL_LIMITS.stall),
      againAfterMs: z
        .array(z.number().int().nonnegative())
        .max(50)
        .default([...DEFAULT_GOAL_LIMITS.againAfterMs]),
      askAgain: z.number().int().nonnegative().max(10).default(DEFAULT_GOAL_LIMITS.askAgain),
    })
    .prefault({}),
})

export type GoalPolicy = z.infer<typeof goalPolicySchema>

export class GoalPolicyError extends Error {
  constructor(issues: string) {
    super(`The goal policy is missing or invalid: ${issues}`)
    this.name = 'GoalPolicyError'
  }
}

export function parsePolicy(input: unknown): GoalPolicy {
  const parsed = goalPolicySchema.safeParse(input)
  if (parsed.success) return parsed.data
  const issues = parsed.error.issues.map(issue => `${issue.path.join('.')}: ${issue.message}`)
  throw new GoalPolicyError(issues.join('; '))
}
