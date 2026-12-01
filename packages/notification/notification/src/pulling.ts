import {
  instantSchema,
  locatorSchema,
  type Instant,
  type PullAnswer,
  type PulledEvent,
  type PullState,
  type SourceName,
} from '@omne-harness/notification-contract'

/** The host's own floor on the wait between two pulls of one source, whatever the source declares. */
export const PULL_FLOOR_MS = 10_000
/** How many failures in a row open 信源断了, and the longest a failing pull waits before the next try. */
export const PULL_FAILURE_LIMIT = 5
export const PULL_BACKOFF_CAP_MS = 3_600_000

/** What came of one pull: every event handed over, the events not taken now (the cursor stays), or no good answer. */
export type PullOutcome =
  | Readonly<{ kind: 'pulled'; cursor: string | null }>
  | Readonly<{ kind: 'kept' }>
  | Readonly<{ kind: 'failed' }>

const later = (now: Instant, ms: number): Instant =>
  instantSchema.parse(new Date(Date.parse(now) + ms).toISOString())

export const pullInterval = (everyMs: number): number => Math.max(everyMs, PULL_FLOOR_MS)

export const firstPullState = (source: SourceName): PullState => ({
  source,
  cursor: null,
  failures: 0,
  nextAt: null,
  downSince: null,
})

/** A pull is made only while somebody subscribes, and not before its time. */
export function pullDue(state: PullState, wanted: boolean, now: Instant): boolean {
  return wanted && (state.nextAt === null || state.nextAt <= now)
}

export function afterPull(
  state: PullState,
  outcome: PullOutcome,
  everyMs: number,
  now: Instant,
): PullState {
  const interval = pullInterval(everyMs)
  if (outcome.kind === 'pulled')
    return {
      ...state,
      cursor: outcome.cursor,
      failures: 0,
      nextAt: later(now, interval),
      downSince: null,
    }
  if (outcome.kind === 'kept') return { ...state, nextAt: later(now, interval) }
  const failures = state.failures + 1
  const wait = Math.min(interval * 2 ** (failures - 1), PULL_BACKOFF_CAP_MS)
  const down = failures >= PULL_FAILURE_LIMIT ? (state.downSince ?? now) : state.downSince
  return { ...state, failures, nextAt: later(now, wait), downSince: down }
}

const text = (value: unknown, min = 0, max = Number.MAX_SAFE_INTEGER): value is string =>
  typeof value === 'string' && value.length >= min && value.length <= max

function eventOf(value: unknown): PulledEvent | null {
  if (typeof value !== 'object' || value === null) return null
  const { id, type, subject, at, title, body, locator } = value as Record<string, unknown>
  const when = instantSchema.safeParse(at)
  const where = locator === null ? null : locatorSchema.safeParse(locator)
  if (!text(id, 1, 200) || !text(type, 1) || !text(title) || !text(body) || !when.success)
    return null
  if (subject !== null && !text(subject, 1)) return null
  if (where !== null && !where.success) return null
  return {
    id,
    type,
    subject,
    at: when.data,
    title,
    body,
    locator: where === null ? null : where.data,
  }
}

/** A pull's answer comes from code outside: read as data, all of it or none. */
export function readPullAnswer(value: unknown): PullAnswer | null {
  if (typeof value !== 'object' || value === null) return null
  const { events, cursor } = value as Record<string, unknown>
  if (!Array.isArray(events) || (cursor !== null && !text(cursor, 1))) return null
  const read = events.map(eventOf)
  return read.every(each => each !== null) ? { events: read as PulledEvent[], cursor } : null
}
