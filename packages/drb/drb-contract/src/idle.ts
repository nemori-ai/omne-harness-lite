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

function idleSince({ users, touched }: IdleFacts): Instant | null {
  if (users.includes(null)) return null
  const since = (users as readonly Instant[]).reduce<Instant | null>(
    (late, each) => (late === null || each > late ? each : late),
    null,
  )
  return since ?? touched
}

function idleFor(facts: IdleFacts): number {
  const since = idleSince(facts)
  return since === null ? -1 : Date.parse(facts.now) - Date.parse(since)
}

/** Asleep only under an idle policy when every user, or the record when there is none, is idle long enough. */
export function decideIdle(facts: IdleFacts): IdleStep {
  const { policy, sleeping } = facts
  const asleep = policy.kind === 'idle' && idleFor(facts) >= policy.afterMinutes * MINUTE
  if (asleep === sleeping) return 'stay'
  return asleep ? 'sleep' : 'wake'
}

/** The earliest instant time alone can ask an awake DRB to sleep: its minutes after it fell idle, or after now while a user is busy. Null when no instant does: it sleeps already, or its policy never sleeps. */
export function idleDue(facts: IdleFacts): Instant | null {
  const { policy, sleeping, now } = facts
  if (policy.kind !== 'idle' || sleeping) return null
  const from = Date.parse(idleSince(facts) ?? now)
  return new Date(from + policy.afterMinutes * MINUTE).toISOString() as Instant
}

/** When the DRB was last touched by anything but sleeping and waking, the latest such time: its own sleep must not wake it. */
export function touchedAt(records: readonly RecordEntry[]): Instant | null {
  const touches = records.filter(({ what }) => what.kind !== 'slept' && what.kind !== 'woke')
  return touches.reduce<Instant | null>(
    (late, { at }) => (late === null || at > late ? at : late),
    null,
  )
}
