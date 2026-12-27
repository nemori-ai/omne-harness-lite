import type { FileSource } from '@omne-harness/file-view-contract'
import type { ItemPutter, Reader } from '@omne-harness/shell-contract'
import type { TenantId } from '@omne-harness/public-contract'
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

export type SurfaceSeen = Readonly<{
  mention: FileMention
  version: string
  chosen: Readonly<{
    text: string
    lines?: Readonly<{ from: number; to: number }>
    isDrafted: boolean
  }> | null
}>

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

export type Doing =
  | Readonly<{ kind: 'unread' | 'unreadable' | 'nothing' }>
  | Readonly<{ kind: 'doing'; words: string; result: string | null; atMs: number }>

export interface DoingReader {
  read(tenant: string, session: string): Doing
  subscribe(tenant: string, session: string, listener: () => void): () => void
}

export interface SessionOpening {
  make(
    given: Readonly<{ scope: string; workspace: string; instance: string; operation: string }>,
  ): Promise<
    Readonly<{ kind: 'made'; session: string }> | Readonly<{ kind: 'not-made'; reason: string }>
  >
  show(session: string, side: string | null): void
}

export type CompareFiles = (
  two: Readonly<{ name: string; before: FileSource | null; after: FileSource | null }>,
) => ReactNode
export type ComparesFiles = Reader<Readonly<{ compare?: CompareFiles }>>

export type ToolCallTold = Readonly<{
  session: string
  call: string | null
  callId: string | null
  startedAtMs: number | null
  arguments: unknown
  state: 'writing' | 'working' | 'completed' | 'failed' | 'no-result'
  why: 'denied' | 'cancelled' | 'ended' | null
  result: string | null
  brief: string | null
  gathered: readonly ToolCallTold[] | null
}>

export interface SessionTitles {
  read(tenant: TenantId, sessions: readonly string[]): Promise<ReadonlyMap<string, string | null>>
}
