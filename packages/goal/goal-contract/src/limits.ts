/** The numbers a deployment sets of how a goal is kept going. */
export type GoalLimits = Readonly<{
  /** After this many checks in a row that read something new and came no closer, the goal stops. */
  stall: number
  /** How long to wait before starting again after each interruption in a row. One more than these, and the goal stops. */
  againAfterMs: readonly number[]
  /** How many more times one request of a judging is asked when it got no whole answer. */
  askAgain: number
}>

export const DEFAULT_GOAL_LIMITS: GoalLimits = Object.freeze({
  stall: 9,
  againAfterMs: Object.freeze([10_000, 60_000, 300_000, 900_000, 1_800_000, 3_600_000, 7_200_000]),
  askAgain: 2,
})

const later = (now: string, ms: number): string => new Date(Date.parse(now) + ms).toISOString()

/** When the work goes on after one more interruption, `before` having come in a row. Null: they were too many. */
export function againAt(limits: GoalLimits, before: number, now: string): string | null {
  const wait = limits.againAfterMs[before]
  return wait === undefined ? null : later(now, wait)
}
