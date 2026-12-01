import type { Instant, Locator, SourceName, TenantId } from './values.ts'

/** The standing type the host adds to every source that pulls, and the block of the tenant its items are in. */
export const SOURCE_DOWN_TYPE = 'omne.source-down'
export const PULL_TROUBLES_KEY = 'notification.pull-troubles'

/** What the host gives a pull: the cursor it gave back last time, null the first time. `principal` opens the ports. */
export type PullInput = Readonly<{ principal: unknown; tenant: TenantId; cursor: string | null }>

/** One event a pull gives back; its id is the event id of the send, so pulling the same one again is recalled. */
export type PulledEvent = Readonly<{
  id: string
  type: string
  subject: string | null
  at: Instant
  title: string
  body: string
  locator: Locator | null
}>

/** What a pull answers: the events since the cursor, oldest first, and the cursor to give next time. */
export type PullAnswer = Readonly<{ events: readonly PulledEvent[]; cursor: string | null }>

export type SourcePull = (input: PullInput) => Promise<unknown>

/** The pull state of one source of one tenant: kept, so a restart goes on from the cursor and the failures. */
export type PullState = Readonly<{
  source: SourceName
  cursor: string | null
  failures: number
  nextAt: Instant | null
  /** Since when the pull has failed as many times as it may: 信源断了 is open while this is not null. */
  downSince: Instant | null
}>
