import { cancelled, handedAgain } from './awaited.ts'
import { againAt, type GoalLimits } from './limits.ts'
import type { BrokeOff, GoalRecord, Wake } from './record.ts'
import { transition } from './transition.ts'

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

/** The round of the work broke off: it goes on after a while. When only a person can mend it (`mends`), or it happened too often, the goal stops. Null: no goal is in progress. */
export function interrupted(
  record: GoalRecord,
  input: Interrupted & Readonly<{ call: string; mends?: 'person' }>,
): GoalRecord | null {
  const wake = input.mends === 'person' ? null : goingOnAgain(record, 'round-failed', input)
  const step = transition(record.state, { kind: 'interrupt', again: wake !== null })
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
  }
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
