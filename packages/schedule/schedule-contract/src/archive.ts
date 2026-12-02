import type { ScheduleInstant, ScheduleOwner } from './values.ts'
import type { ScheduleAuthor } from './views.ts'

/** One period's result to archive where the result policy says: the carrier `archive:<providerRef>` takes it. */
export type ScheduleArchiveRequest = Readonly<{
  owner: ScheduleOwner
  /** Who made the schedule: the archive is done as this author. */
  author: ScheduleAuthor
  target: Readonly<{ providerRef: string; targetRef: string }>
  result: Readonly<{
    /** The result's own identity: the series and the time it was due, or the Job. The same identity again is the same archive. */
    identity: string
    dueAt: ScheduleInstant
    reportRef: string
    text: string
  }>
}>

/** What one archive came to. `blocked`: the target refused it, the same request will not pass. `failed`: it was made and failed.
 * `unavailable`: nothing was made, ask again later. `unknown`: not known; ask again with the same request, it is never made twice. */
export type ScheduleArchiveAnswer =
  | Readonly<{ kind: 'archived'; ref: string; recalled: boolean }>
  | Readonly<{ kind: 'blocked' | 'failed' | 'unavailable' | 'unknown'; reason: string }>

/** A carrier that stores results; asking it again with a request of the same result identity answers the first one. */
export interface ScheduleArchiveCarrier {
  archive(request: ScheduleArchiveRequest): Promise<ScheduleArchiveAnswer>
}
