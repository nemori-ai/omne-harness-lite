import type { FileSource } from '@omne-harness/file-view-contract'
import type { ItemPutter } from '@omne-harness/shell-contract'
import type { ReactNode } from 'react'

/** One workspace a session works in. `subdirectory`: only that directory of the instance is. A reason is words for a person; `path`: where it was, null when that is not known. */
export type AttachedPlace = Readonly<{
  workspace: string
  instance: string
  subdirectory: string | null
  name: string
  writable: boolean
  standing:
    | Readonly<{ kind: 'usable' }>
    | Readonly<{ kind: 'unusable' | 'unread'; reason: string; path?: string | null }>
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
  /** Opens the choice of what the session works in; or why it cannot be opened now, in words for a person. */
  choose(tenant: string, session: string): true | string
}

export type FileMention = Readonly<{
  source: string
  identity: string
  shown: string
  within: string
}>

export type PointedThing = Readonly<{
  source: string
  identity: string
  version: string | null
  shown: string
  kind: string
  icon: string
  name: string
  within: string
}>

type MentionGiven = Readonly<{
  tenant: string
  session: string
  mention: Readonly<{ identity: string }>
}>
export interface MentionOpener {
  open(given: MentionGiven): Promise<'opened' | 'gone' | 'cannot'>
  copy(given: MentionGiven): Promise<Readonly<{
    name: string
    bytes: number
    read: (to?: number) => Promise<Uint8Array>
  }> | null>
}
export type MentionOpenSink = Readonly<{
  put: (shell: ItemPutter, key: string, item: MentionOpener) => () => unknown
}>

export interface Pointing {
  readonly drag: string
  point(things: readonly PointedThing[]): true | string
  offer(give: () => readonly PointedThing[]): () => void
}

export interface SideOpener {
  open(session: string, side: string): void
}

/** What is in front of the person on a surface: a file, and what they chose in it. */
export type SurfaceSeen = Readonly<{
  mention: FileMention
  version: string
  chosen: Readonly<{
    text: string
    lines?: Readonly<{ from: number; to: number }>
    isDrafted: boolean
  }> | null
}>

/** A tab that is drawn by whoever opens it; opened again by the same identity it is the same tab. */
export type ShownSurface = Readonly<{
  identity: string
  title: string
  origin: string
  draw: () => ReactNode
  seen: Readonly<{
    read: () => SurfaceSeen | null
    watch: (listener: () => void) => () => void
  }>
}>

/** Draws a surface in a tab beside the session open now; null while none is. */
export interface SurfacePlace {
  here(): ((surface: ShownSurface) => 'opened' | 'left') | null
}

/** Shows a file, and with it what its workspace asks about it, beside the session open now; null while none is. */
export interface FilePlace {
  here():
    | ((
        file: Readonly<{ source: FileSource; ask: ReactNode; mention: () => FileMention | null }>,
      ) => 'opened' | 'left')
    | null
}

/** Keeps what a person set for themselves, on their account. Whoever knows accounts gives it. */
export type AccountPreferences = Readonly<{
  read(
    name: string,
  ): Promise<
    | Readonly<{ kind: 'read'; value: string | null; revision: string }>
    | Readonly<{ kind: 'failed'; why: string }>
  >
  write(
    name: string,
    value: string,
    expected: string,
  ): Promise<
    | Readonly<{ kind: 'written' | 'conflict'; revision: string }>
    | Readonly<{ kind: 'unknown' }>
    | Readonly<{ kind: 'failed'; why: string }>
  >
}>
