import type { Instant, RecordEntry, SleepPolicy } from './values.ts'

/** One step of the idle check: toward the standing the policy and the users ask for, or none. */
export type IdleStep = 'sleep' | 'wake' | 'stay'
export type IdleFacts = Readonly<{
  policy: SleepPolicy
  sleeping: boolean
  /** Since when each consumer using it is idle; null while one is busy. */
  users: readonly (Instant | null)[]
  /** The last record entry that is no sleep or wake: idle from there when no consumer uses it. */
  touched: Instant
  now: Instant
}>

const MINUTE = 60_000

function idleFor({ users, touched, now }: IdleFacts): number {
  if (users.includes(null)) return -1
  const since = (users as readonly Instant[]).reduce(
    (late, each) => (each > late ? each : late),
    '',
  )
  return Date.parse(now) - Date.parse(since === '' ? touched : since)
}

/** Asleep only under an idle policy when every user, or the record when there is none, is idle long enough. */
export function decideIdle(facts: IdleFacts): IdleStep {
  const { policy, sleeping } = facts
  const asleep = policy.kind === 'idle' && idleFor(facts) >= policy.afterMinutes * MINUTE
  if (asleep === sleeping) return 'stay'
  return asleep ? 'sleep' : 'wake'
}

/** When the DRB was last touched by anything but sleeping and waking, the latest such time: its own sleep must not wake it. */
export function touchedAt(records: readonly RecordEntry[]): Instant | null {
  const touches = records.filter(({ what }) => what.kind !== 'slept' && what.kind !== 'woke')
  return touches.reduce<Instant | null>(
    (late, { at }) => (late === null || at > late ? at : late),
    null,
  )
}
