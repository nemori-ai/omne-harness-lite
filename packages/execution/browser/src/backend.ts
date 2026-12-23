import type {
  PageChallenge,
  PageEvent,
  PageViewport,
  ScrollDirection,
} from '@omne-harness/browser-contract'
import type { PersonPage } from './live.ts'

export type ScopeKey = string
export type DocumentId = string
export type NodeId = number

export type TreeNode = {
  readonly node: NodeId
  readonly role: string
  readonly name: string
  readonly states: readonly string[]
  readonly value: string | null
  readonly secret: boolean
  readonly parent: NodeId | null
}

export type SeatTrip = 'became-active' | 'window-shown' | 'self-check-failed'

export type Point = { readonly fx: number; readonly fy: number }

export type DriverAction =
  | { readonly do: 'click'; readonly node: NodeId }
  | { readonly do: 'hover'; readonly node: NodeId }
  | ({ readonly do: 'point' } & Point)
  | ({ readonly do: 'hover-point' } & Point)
  | { readonly do: 'fill'; readonly node: NodeId; readonly text: string; readonly secret: boolean }
  | { readonly do: 'select'; readonly node: NodeId; readonly option: string }
  | { readonly do: 'press'; readonly key: string }
  | { readonly do: 'scroll'; readonly direction?: ScrollDirection; readonly node?: NodeId }

export type DriverOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'disabled' }
  | { readonly kind: 'unsuitable' }
  | { readonly kind: 'no-option' }
  | { readonly kind: 'obscured'; readonly by: TreeNode | null }
  /** The gate shut before any input of it was sent. */
  | { readonly kind: 'stopped' }
  | { readonly kind: 'unknown' }

type EpochSeconds = number

export type BrowserCookie = {
  readonly name: string
  readonly value: string
  readonly domain: string
  readonly hostOnly: boolean
  readonly path: string
  readonly secure: boolean
  readonly httpOnly: boolean
  readonly sameSite: 'unspecified' | 'no_restriction' | 'lax' | 'strict'
  readonly expires: EpochSeconds | null
}

export type BrowserStorage = Readonly<Record<string, string>>

export type BrowserStorageOrigin = Readonly<{ origin: string; items: BrowserStorage }>

export type Picture = {
  readonly width: number
  readonly height: number
  readonly bytes: Uint8Array
}

/** A command of the agent the gate did not let out. */
export class Stopped extends Error {}

/** One tab of the browser process. Every method rejects once the process is gone. What the agent asks passes the gate
 * the tab was opened with, asked in the same turn as the command is sent; `facts`, `still` and `halt` do not. */
export interface DriverPage extends PersonPage {
  document(): Promise<DocumentId>
  go(
    destination: { readonly url: string } | { readonly go: 'back' | 'forward' | 'reload' },
  ): Promise<'arrived' | 'failed' | 'unknown'>
  facts(): Promise<{ readonly url: string; readonly title: string }>
  tree(): Promise<readonly TreeNode[]>
  /** The node resolves and is still in the current document. */
  alive(node: NodeId): Promise<boolean>
  frameOriginOf(node: NodeId): Promise<string | undefined>
  perform(action: DriverAction): Promise<DriverOutcome>
  appears(text: string, withinMs: number): Promise<boolean>
  text(scope: NodeId | null): Promise<string>
  picture(scope: NodeId | null, longSide: number): Promise<Picture>
  hit(point: Point): Promise<NodeId | null>
  canvasShare(): Promise<number>
  challenge(): Promise<PageChallenge | null>
  viewport?(): Promise<PageViewport | null>
  drain(): readonly PageEvent[]
  /** Resolves once every command of the agent sent so far is answered; a page being loaded is not waited for. */
  still(): Promise<void>
  /** Stops loading. */
  halt(): Promise<void>
  close(): Promise<void>
}

export interface BrowserDriver {
  readonly ended: Promise<void>
  /** A tab in the identity of a scope; identities do not see each other's state. `gate` says whether the agent may
   * use it now. */
  open(identity: ScopeKey, gate: () => boolean): Promise<DriverPage>
  /** A page the person has their hands in opened a window. Whoever answers with its gate holds the page from then on;
   * with none it is closed. */
  onOpened(listener: (opener: DriverPage, page: DriverPage) => (() => boolean) | undefined): void
  forget(identity: ScopeKey): Promise<void>
  export(identity: ScopeKey): Promise<readonly BrowserCookie[]>
  import(identity: ScopeKey, cookies: readonly BrowserCookie[]): Promise<void>
  onCookies(listener: (identity: ScopeKey) => void): void
  exportStorage(identity: ScopeKey): Promise<readonly BrowserStorageOrigin[]>
  importStorage(identity: ScopeKey, origins: readonly BrowserStorageOrigin[]): Promise<void>
  onStorage(listener: (identity: ScopeKey) => void): void
  stop(): Promise<void>
}

/** What one operating system's backend gives. It knows nothing of who owns a tab; it refuses to start
 * once the seat of this machine was touched, and says which way. */
export interface BrowserBackend {
  start(input: {
    readonly tripped: (which: SeatTrip) => void
    readonly signal: AbortSignal
  }): Promise<BrowserDriver | { readonly unavailable: string; readonly tripped?: SeatTrip }>
}

/** The machine-wide seat of one browser process; its one owner is elsewhere. */
export interface ProcessLease {
  acquire(): Promise<'held' | 'full' | 'unreachable'>
  release(): Promise<void>
}

export type BrowserPolicy = {
  readonly tabsPerTenant: number
  readonly queuePerTab: number
  readonly idleStopMs: number
  readonly tabIdleMs: number
  readonly waitMs: number
  readonly outlineBytes: number
  readonly changeBytes: number
  readonly readChars: number
  readonly readCharsMax: number
  /** How long to wait before a card that could not be closed is tried again. */
  readonly lapseRetryMs: number
}

export const DEFAULT_BROWSER_POLICY: BrowserPolicy = {
  tabsPerTenant: 20,
  queuePerTab: 4,
  idleStopMs: 300_000,
  tabIdleMs: 1_800_000,
  waitMs: 5_000,
  outlineBytes: 3_200,
  changeBytes: 1_200,
  readChars: 12_000,
  readCharsMax: 64_000,
  lapseRetryMs: 5_000,
}

export type Timers = { after(ms: number, run: () => void): () => void }
