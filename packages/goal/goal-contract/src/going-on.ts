import { cancelled, handedAgain } from './awaited.ts'
import type { GoalBody } from './body.ts'
import { againAt, type GoalLimits } from './limits.ts'
import type { BrokeOff, GoalRecord, Wake } from './record.ts'
import type { Broke, SpentUnit } from './state.ts'
import { transition } from './transition.ts'
import { stillSpent } from './verdict.ts'

export type Interrupted = Readonly<{ execution: string; now: string; limits: GoalLimits }>
/** The reminder that sends the work on again after it broke off, or null when it broke off too often. */
export function goingOnAgain(
  { state, version }: GoalRecord,
  why: BrokeOff['why'],
  { execution, now, limits }: Interrupted,
): Wake | null {
  const before = 'interrupted' in state ? (state.interrupted ?? 0) : 0
  const notBefore = againAt(limits, before, now)
  if (notBefore === null) return null
  const request = `again/${String(state.generation)}/${String(version + 1)}`
  return { kind: 'again', request, notBefore, after: { why, execution } }
}

/** The round of the work broke off: it goes on after a while. When only a person can mend it (`broke`), or it happened too often, the goal stops. Null: no goal is in progress. */
export function interrupted(
  record: GoalRecord,
  input: Interrupted & Readonly<{ call: string; broke?: Broke }>,
): GoalRecord | null {
  const { broke } = input
  const wake = broke === undefined ? goingOnAgain(record, 'round-failed', input) : null
  const step = transition(
    record.state,
    wake === null
      ? { kind: 'interrupt', again: false, broke: broke ?? 'kept-breaking' }
      : { kind: 'interrupt', again: true },
  )
  if (step.kind !== 'changed') return null
  const { examination } =
    step.next.status === 'settled'
      ? cancelled(record.examination)
      : { examination: record.examination }
  return {
    ...record,
    version: record.version + 1,
    state: step.next,
    examination,
    wake,
    observed: { call: input.call, answer: 'pass' },
    brokeOff: input.execution,
  }
}

/** The last round of the work is over as failed: a goal in progress goes on from it as from one its check saw fail. Null: it was counted before, or no goal is in progress. `later`: a reminder that begins a round still counts as owed, and nobody can tell whether it is yet to begin one or began this one. */
export function brokeUnseen(
  record: GoalRecord,
  input: Interrupted & Readonly<{ broke?: Broke }>,
): GoalRecord | 'later' | null {
  if (record.brokeOff === input.execution) return null
  const next = interrupted(record, { ...input, call: `${input.execution}/ended` })
  const begins = record.wake !== null && record.wake.kind !== 'again'
  return next !== null && begins ? 'later' : next
}

/** What of the budget stopped this goal and is still used up under this body, or null: only once it is null does the goal go on. */
export function spentUnder(
  { state, body, examination }: Pick<GoalRecord, 'state' | 'body' | 'examination'>,
  under: GoalBody = body,
): SpentUnit | null {
  if (state.status !== 'paused' || state.pause.by !== 'verdict') return null
  const { spent } = state.pause
  const used = { rounds: state.rounds, examinations: examination.used }
  return spent !== undefined && stillSpent(under, spent, used) ? spent : null
}

/** The round an examination was given broke off: the batch goes out again after a while. Null: it went out too often, or the budget holds no more examinations. */
export function examinedAgain(
  record: GoalRecord,
  { now, limits }: Pick<Interrupted, 'now' | 'limits'>,
): GoalRecord | null {
  const { state, body, examination } = record
  if (state.status === 'settled' || examination.batch === null) return null
  const most = body.exits
    .find(exit => exit.kind === 'budget')
    ?.limits.find(({ unit }) => unit === 'examinations')?.amount
  const notBefore = againAt(limits, examination.batch.tries ?? 0, now)
  if (notBefore === null || (most !== undefined && examination.used >= most)) return null
  return {
    ...record,
    version: record.version + 1,
    examination: handedAgain(examination, notBefore),
  }
}
