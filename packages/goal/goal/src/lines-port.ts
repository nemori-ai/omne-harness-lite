import type { GoalLineId } from '@omne-harness/goal-contract'
import type { PortRead } from './ports.ts'

/** A session work is done in: what is read, stopped and sent to. Never what a goal is kept under. */
export type WorkSession = string & { readonly __workSession: unique symbol }

/** A line of work and the sessions it went through, the first one first; the last one goes on with it. `created`: that one is there already. */
export type WorkLine = Readonly<{
  line: GoalLineId
  segments: readonly [WorkSession, ...WorkSession[]]
  created: boolean
}>

export interface GoalLines {
  /** The line of work of a session. A session nothing is known of is a line of its own. */
  read(tenant: string, session: string): Promise<PortRead<WorkLine>>
}

export const headOf = ({ segments }: WorkLine): WorkSession => segments.at(-1) ?? segments[0]

/** The last session of a line that is there already: what is owed to the line is first sent to it. */
export const addressOf = (work: WorkLine): WorkSession =>
  (work.created ? undefined : work.segments.at(-2)) ?? headOf(work)
