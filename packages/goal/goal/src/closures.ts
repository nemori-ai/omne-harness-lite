import {
  isImpliedKey,
  lineOfKey,
  type GoalLineId,
  type GoalOutcome,
  type GoalRecord,
} from '@omne-harness/goal-contract'
import type { WorkSession } from './lines-port.ts'

/** A goal that settled, in the words of goals: whose it was, which one, how it ended, what it was for, and the session the work was in then. */
export type GoalClosure = Readonly<{
  line: GoalLineId
  session: WorkSession
  generation: number
  outcome: GoalOutcome
  purpose: string
  exit: string | null
  at: string
}>

/** `taken` and `refused` end the debt; `unavailable` and `unknown` leave it owed, told again with the same identity. */
export type ClosureAnswer =
  | Readonly<{ kind: 'taken' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown' }>

/** Tells the outside that a goal settled. Goals do not know who listens. */
export interface GoalClosures {
  told(tenant: string, closure: GoalClosure): Promise<ClosureAnswer>
}

/** The write that settles a goal owes its closure in the same record. An implied goal, one already settled, or one its
 * establisher owns (a Job's: whoever set it tells of its own outcome) owes none. */
export function withClosure(before: GoalRecord | null, next: GoalRecord, at: string): GoalRecord {
  if (next.state.status !== 'settled' || isImpliedKey(next.session)) return next
  if (next.state.attendance !== 'attended') return next
  const same = before !== null && before.state.generation === next.state.generation
  if (same && before.state.status === 'settled') return next
  return { ...next, closure: { at } }
}

/** The closure a record owes, or null. */
export function closureOf(record: GoalRecord, session: WorkSession): GoalClosure | null {
  const { closure, state, body } = record
  if (closure === null || state.status !== 'settled') return null
  const { outcome } = state
  const exit =
    outcome.kind === 'exit'
      ? (body.exits.find(entry => entry.id === outcome.exit)?.statement ?? outcome.exit)
      : null
  return {
    line: lineOfKey(record.session),
    session,
    generation: state.generation,
    outcome,
    purpose: body.purpose,
    exit,
    at: closure.at,
  }
}

export const settlesDebt = (answer: ClosureAnswer): boolean =>
  answer.kind === 'taken' || answer.kind === 'refused'
