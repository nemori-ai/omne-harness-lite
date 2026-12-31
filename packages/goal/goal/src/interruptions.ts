import {
  interrupted,
  isImpliedKey,
  sessionOfKey,
  type Check,
  type CheckAnswer,
  type GoalRecord,
} from '@omne-harness/goal-contract'
import { done, type Answer } from './answers.ts'
import type { GoalsDependencies } from './goals.ts'
import type { createWriting } from './writing.ts'

const PASS: CheckAnswer = { kind: 'pass' }

/** The round ends as failed: the goal of the session goes on after a while. One the session implies ends with the round, as the input that asked for it does. */
export async function failed(
  commit: ReturnType<typeof createWriting>['commit'],
  deps: Pick<GoalsDependencies, 'clock' | 'limits'>,
  tenant: string,
  record: GoalRecord | null,
  { call, execution }: Check,
): Promise<Answer<CheckAnswer> | 'again'> {
  if (record === null || isImpliedKey(record.session)) return done(PASS)
  const how = { call, execution, now: deps.clock.now(), limits: deps.limits }
  const next = interrupted(record, how)
  if (next === null) return done(PASS)
  const written = await commit(tenant, record, next)
  return written === 'stale' ? 'again' : written.kind === 'done' ? done(PASS) : written
}

/** Whether an owed reminder goes out now. One that sends the work on after it broke off waits for its moment and for that round to be over; it is dropped when another round came or somebody stopped the work, and a round only a person can mend stops the goal instead. */
export async function dueNow(
  deps: Pick<GoalsDependencies, 'sessions' | 'clock' | 'limits'>,
  tenant: string,
  record: GoalRecord,
): Promise<'now' | 'later' | 'dropped' | GoalRecord> {
  const { after, notBefore } = record.wake ?? {}
  if (after === undefined) return 'now'
  const { why, execution } = after
  const read = await Promise.resolve()
    .then(() => deps.sessions.after(tenant, sessionOfKey(record.session), execution))
    .catch(() => ({ kind: 'unavailable' }) as const)
  if (read.kind === 'unavailable' || read.value.kind === 'ending') return 'later'
  if (read.value.kind === 'passed') return 'dropped'
  if (read.value.outcome !== (why === 'round-failed' ? 'failed' : 'completed')) return 'dropped'
  const now = deps.clock.now()
  const how = { call: record.observed?.call ?? execution, execution, now, limits: deps.limits }
  const { broke } = read.value
  if (broke !== undefined) return interrupted(record, { ...how, broke }) ?? 'dropped'
  return notBefore !== undefined && now < notBefore ? 'later' : 'now'
}
