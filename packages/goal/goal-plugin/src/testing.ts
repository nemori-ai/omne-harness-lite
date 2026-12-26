import type { WorkLine, WorkSession } from '@omne-harness/goal'
import { GoalLineIdSchema, type GoalLineId } from '@omne-harness/goal-contract'

export { goalPartsKey } from './parts.ts'
export { EXAMINING_NEED, goalConditions } from './standing.ts'

export const lineId = (text: string): GoalLineId => GoalLineIdSchema.parse(text)
export const workSession = (text: string): WorkSession => text as WorkSession

/** A line of work through these sessions; the last one goes on with it. */
export const lineThrough = (first: string, ...rest: readonly string[]): WorkLine => ({
  line: lineId(first),
  segments: [workSession(first), ...rest.map(workSession)],
  created: true,
})
