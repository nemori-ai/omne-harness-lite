import type { EntryId, SessionId } from '@omne-harness/session-contract'
import type { Closeness } from './closeness.ts'
import type { SearchPart, SearchableKind } from './extract.ts'
import type { Snippet } from './snippet.ts'

export type SearchHit = Readonly<{
  session: SessionId
  /** Which session of the work thread it was said in, the first being 1. */
  segment: number
  /** The entry of the message: a start for reading the history around it. */
  position: EntryId
  kind: SearchableKind
  /** What the match stands in: words said, a thought, or a tool call. */
  part: SearchPart
  /** The time it counts at: its commit's, or the last one recorded before it; null: none was. */
  at: number | null
  snippet: Snippet
  /** The title of the session now, and whether it is archived. */
  title: string | null
  archived: boolean
}>

/** A hit before the list of sessions is asked what the session is called. */
export type FoundHit = Omit<SearchHit, 'title' | 'archived'> & Readonly<{ closeness?: Closeness }>
