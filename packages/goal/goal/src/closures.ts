import {
  handedNote,
  isImpliedKey,
  sessionOfKey,
  waitingForPerson,
  type GoalLimits,
  type GoalOutcome,
  type GoalRecord,
} from '@omne-harness/goal-contract'

type OfGoal = Readonly<{ session: string; generation: number; purpose: string; at: string }>
export type GoalClosure = OfGoal &
  (
    | Readonly<{ kind: 'closed'; outcome: GoalOutcome; exit: string | null }>
    | Readonly<{ kind: 'waits'; why: string }>
  )

/** `taken` and `refused` end the debt; `unavailable` and `unknown` leave it owed, told again with the same identity. */
export type ClosureAnswer =
  | Readonly<{ kind: 'taken' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unavailable' }>
  | Readonly<{ kind: 'unknown' }>

/** Tells the outside that a goal settled or waits for the person. Goals do not know who listens. */
export interface GoalClosures {
  told(tenant: string, closure: GoalClosure): Promise<ClosureAnswer>
}

const waits = (record: GoalRecord): boolean =>
  (record.state.status === 'paused' && record.state.pause.by === 'verdict') ||
  waitingForPerson(record).length > 0

/** The write that settles a goal, or leaves it to its person, owes that it be told in the same record. An implied goal, one that stood so before, or one its
 * establisher owns (a Job's: whoever set it tells of its own outcome) owes nothing new. What no longer stands is not told any more. */
export function withClosure(before: GoalRecord | null, next: GoalRecord, at: string): GoalRecord {
  if (isImpliedKey(next.session) || next.state.attendance !== 'attended') return next
  const same = before !== null && before.state.generation === next.state.generation ? before : null
  if (next.state.status === 'settled')
    return same?.state.status === 'settled' ? next : { ...next, closure: { at } }
  if (!waits(next)) return next.closure === null ? next : { ...next, closure: null }
  const stood = same !== null && waits(same) && same.state.status === next.state.status
  return stood ? next : { ...next, closure: { at, waits: true } }
}

/** The closure a record owes, or null. */
export function closureOf(record: GoalRecord, limits: GoalLimits): GoalClosure | null {
  const { closure, state, body } = record
  if (closure === null) return null
  const of = {
    session: sessionOfKey(record.session),
    generation: state.generation,
    purpose: body.purpose,
    at: closure.at,
  }
  if (state.status !== 'settled')
    return closure.waits === true
      ? { ...of, kind: 'waits', why: handedNote(record, limits) ?? '' }
      : null
  const { outcome } = state
  const exit =
    outcome.kind === 'exit'
      ? (body.exits.find(entry => entry.id === outcome.exit)?.statement ?? outcome.exit)
      : null
  return { ...of, kind: 'closed', outcome, exit }
}

export const settlesDebt = (answer: ClosureAnswer): boolean =>
  answer.kind === 'taken' || answer.kind === 'refused'
