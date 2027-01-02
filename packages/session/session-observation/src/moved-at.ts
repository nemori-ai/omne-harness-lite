import {
  movedReadings,
  SESSION_READINGS,
  type SessionReading,
  type SessionRevision,
} from '@omne-harness/session-contract'

export type MovedAt = Readonly<Record<SessionReading, SessionRevision>>

const allAt = (revision: SessionRevision): MovedAt =>
  Object.fromEntries(SESSION_READINGS.map(reading => [reading, revision])) as MovedAt

/** The last revision at which each reading may have moved, as the commits heard of tell it. Revisions count by one: after one not heard of, every reading may have moved. */
export class Movements {
  #through = -1n
  #at: MovedAt = allAt('0' as SessionRevision)

  get at(): MovedAt {
    return this.#at
  }

  heard(revision: SessionRevision, kinds: readonly string[]): void {
    const seen = BigInt(revision)
    if (seen > this.#through + 1n) return this.seen(revision)
    if (seen <= this.#through) return
    this.#through = seen
    const moved = movedReadings(kinds).map(reading => [reading, revision])
    if (moved.length > 0) this.#at = { ...this.#at, ...Object.fromEntries(moved) }
  }

  /** The log stands at this revision, however it came there. */
  seen(revision: SessionRevision): void {
    if (BigInt(revision) <= this.#through) return
    this.#through = BigInt(revision)
    this.#at = allAt(revision)
  }
}
