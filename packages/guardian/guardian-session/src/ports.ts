import type { At } from '@omne-harness/guardian-contract'

/** One entry of a log as plain data. `atMs`: when it was committed, where that is known. */
export type LogEntry = Readonly<{
  id: string
  kind: string
  atMs: number | null
  payload: unknown
}>

/** Where the words of a session come from before its own. */
export type CameFrom =
  | Readonly<{ kind: 'main' }>
  | Readonly<{ kind: 'child' | 'handoff'; session: string }>
  /** A run of a job, and who wrote what it is for. `null`: a system did. */
  | Readonly<{
      kind: 'job'
      purpose: string
      by: 'person' | Readonly<{ session: string; atMs: number }> | null
    }>

export type Found = Readonly<{
  hits: readonly Readonly<{ entry: string; kind: string; atMs: number | null }>[]
  /** False: there may be more than these. */
  whole: boolean
}>

/** The files a reminder tells were changed by others; null: it is no such reminder. `source`: who sent it, which no words in it can say. */
export type ChangedIn = (source: string, reminder: string) => readonly string[] | null

/** What a review asks of the logs. Null: it cannot be read now, which is never taken for nothing. */
export type SessionReads = Readonly<{
  /** Every entry of these kinds after this one, in the order of the log. */
  after(at: At, entry: string | null, kinds: readonly string[]): Promise<readonly LogEntry[] | null>
  cameFrom(at: At): Promise<CameFrom | null>
  find(at: At, value: string): Promise<Found | null>
  entry(at: At, id: string): Promise<LogEntry | null>
}>
