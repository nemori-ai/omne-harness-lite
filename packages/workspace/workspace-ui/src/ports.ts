import type { FileSource } from '@omne-harness/file-view-contract'
import type { ReactNode } from 'react'

/** One workspace a session works in. `subdirectory`: only that directory of the instance is. A reason is words for a person. */
export type AttachedPlace = Readonly<{
  workspace: string
  instance: string
  subdirectory: string | null
  name: string
  writable: boolean
  standing: Readonly<{ kind: 'usable' }> | Readonly<{ kind: 'unusable' | 'unread'; reason: string }>
}>

/** What a session works in now: the main workspace first, and one that cannot be used keeps its place. */
export type Attached =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>
  | Readonly<{ kind: 'none' | 'emptied' }>
  | Readonly<{
      kind: 'attached'
      through: Readonly<{ title: string | null; unusable: string | null }> | null
      places: readonly AttachedPlace[]
    }>

/** Tells what a session works in. Whoever knows sessions gives it; the assembly hands it over. */
export interface AttachedReader {
  /** The same value until something of it changed. */
  read(tenant: string, session: string): Attached
  subscribe(tenant: string, session: string, listener: () => void): () => void
  /** Opens the choice of what the session works in; false when it cannot be opened now. */
  choose(tenant: string, session: string): boolean
}

/** Shows a file beside the session that is open now, null while none is; not once a person has left that session.
 *  `ask` is drawn with the file: what its workspace asks the person about it. */
export interface FilePlace {
  here(): ((file: Readonly<{ source: FileSource; ask: ReactNode }>) => 'opened' | 'left') | null
}
