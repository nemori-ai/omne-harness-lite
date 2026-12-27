import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceCopyBody,
  WorkspaceCopyLookedBody,
  WorkspaceLandingBody,
  WorkspaceLandingReadBody,
  WorkspaceProtocol,
} from '@omne-harness/workspace-protocol'
import { Listeners } from './listeners.ts'
import { observeChanges, type ObservingPorts } from './observing.ts'
import { oneAtATime } from './one-at-a-time.ts'
import { readRefusal } from './words.ts'

export type CopiesClient = Pick<
  ClientOf<WorkspaceProtocol>,
  'list-copies' | 'look-at-copy' | 'list-landings' | 'read-landing' | 'observe'
>
export type WorkspaceAt = Readonly<{ tenant: TenantId; workspace: string }>
type Support = Readonly<{ kind: 'supported' }> | Readonly<{ kind: 'unsupported'; reason: string }>

export type ListedCopies = Readonly<{
  copies: readonly WorkspaceCopyBody[]
  support: Support
  more: boolean
}>
export type ListedLandings = Readonly<{
  landings: readonly WorkspaceLandingBody[]
  next: number | null
}>
export type Reading<T> =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'unreadable'; reason: string }>
  | Readonly<{ kind: 'read'; value: T; behind: string | null }>
type Answered<T> = Exclude<Reading<T>, { kind: 'unread' }>

const UNREAD = { kind: 'unread' } as const
const PAGES = 4
const WORKSPACES_KEPT = 20

type Held = {
  readonly at: WorkspaceAt
  copies: Reading<ListedCopies>
  readonly landings: Map<string, Reading<ListedLandings>>
  readonly looks: Map<string, Readonly<{ of: number; look: Reading<WorkspaceCopyLookedBody> }>>
  watchers: number
  behind: string | null
  stop: () => void
}

async function answered<T>(
  call: () => Promise<Readonly<{ outcome: string; body?: unknown }>>,
): Promise<Answered<T>> {
  const { outcome, body } = await call().catch(() => ({ outcome: 'unavailable', body: undefined }))
  return outcome === 'succeeded'
    ? { kind: 'read', value: body as T, behind: null }
    : { kind: 'unreadable', reason: readRefusal(outcome) }
}

const over = <T>(before: Reading<T>, now: Answered<T>): Reading<T> =>
  now.kind === 'unreadable' && before.kind === 'read'
    ? { ...before, behind: `${now.reason}，看到的可能是旧的。` }
    : now

export const isClosed = ({ stage }: WorkspaceCopyBody): boolean =>
  (typeof stage === 'string' ? stage : stage.kind) === 'closed'

/** The copies of the workspaces somebody looks at now, and what landed of them. What was read of a workspace nobody
 *  looks at any more is kept for the next look, of the last twenty. */
export class CopiesBook {
  readonly told = new Listeners()
  private readonly held = new Map<string, Held>()
  private readonly client: CopiesClient
  private readonly ports: ObservingPorts | undefined

  constructor(client: CopiesClient, ports?: ObservingPorts) {
    this.client = client
    this.ports = ports
  }

  copies(at: WorkspaceAt): Reading<ListedCopies> {
    return this.held.get(keyOf(at))?.copies ?? UNREAD
  }

  /** Why what is shown may be old, while nothing can be heard of the workspace. */
  behind(at: WorkspaceAt): string | null {
    return this.held.get(keyOf(at))?.behind ?? null
  }

  landings(at: WorkspaceAt, source: string): Reading<ListedLandings> {
    return this.held.get(keyOf(at))?.landings.get(source) ?? UNREAD
  }

  /** How a copy is on the disk; read when it is asked for, and again once the copy has changed. */
  look(
    at: WorkspaceAt,
    { copy, changedAtMs }: WorkspaceCopyBody,
  ): Reading<WorkspaceCopyLookedBody> {
    const held = this.held.get(keyOf(at))
    if (held === undefined || held.watchers === 0) return UNREAD
    const known = held.looks.get(copy)
    if (known?.of === changedAtMs) return known.look
    const before = known?.look ?? UNREAD
    held.looks.set(copy, { of: changedAtMs, look: before })
    void answered<WorkspaceCopyLookedBody>(() =>
      this.client['look-at-copy']({ ...held.at, copy }),
    ).then(now => {
      if (held.looks.get(copy)?.of !== changedAtMs) return
      held.looks.set(copy, { of: changedAtMs, look: over(before, now) })
      this.told.tell()
    })
    return before
  }

  readLanding(at: WorkspaceAt, landing: string): Promise<Answered<WorkspaceLandingReadBody>> {
    return answered(() => this.client['read-landing']({ ...at, landing }))
  }

  /** Reads and hears of the workspace until what it gives back is called; `source`: its landings too. */
  watch(at: WorkspaceAt, source?: string): () => void {
    const held = this.open(at)
    held.watchers += 1
    if (source !== undefined && !held.landings.has(source)) {
      held.landings.set(source, UNREAD)
      void this.readLandings(held, source)
    }
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      held.watchers -= 1
      if (held.watchers === 0) held.stop()
    }
  }

  async readCopiesAgain(at: WorkspaceAt): Promise<void> {
    const held = this.held.get(keyOf(at))
    if (held !== undefined) await this.readCopies(held)
  }

  async readAgain(at: WorkspaceAt, source: string): Promise<void> {
    const held = this.held.get(keyOf(at))
    if (held !== undefined) await this.readLandings(held, source)
  }

  async readMore(at: WorkspaceAt, source: string): Promise<void> {
    const held = this.held.get(keyOf(at))
    const shown = held?.landings.get(source)
    if (held === undefined || shown?.kind !== 'read' || shown.value.next === null) return
    const page = await this.landingsPage(held.at, source, shown.value.next)
    if (held.landings.get(source) !== shown) return
    held.landings.set(
      source,
      page.kind === 'read'
        ? {
            ...page,
            value: { ...page.value, landings: [...shown.value.landings, ...page.value.landings] },
          }
        : over(shown, page),
    )
    this.told.tell()
  }

  private open(at: WorkspaceAt): Held {
    const key = keyOf(at)
    const known = this.held.get(key)
    if (known !== undefined && known.watchers > 0) return known
    const { tenant, workspace } = at
    const held: Held = known ?? {
      at: { tenant, workspace },
      copies: UNREAD,
      landings: new Map(),
      looks: new Map(),
      watchers: 0,
      behind: null,
      stop: () => undefined,
    }
    this.held.delete(key)
    this.held.set(key, held)
    this.forgetOldest()
    this.observe(held)
    return held
  }

  private forgetOldest(): void {
    for (const [key, { watchers }] of this.held) {
      if (this.held.size <= WORKSPACES_KEPT) return
      if (watchers === 0) this.held.delete(key)
    }
  }

  private observe(held: Held): void {
    const readCopies = oneAtATime(() => this.readCopies(held))
    const readings = new Map<string, () => Promise<void>>()
    const readAgain = (source: string | undefined): void => {
      void readCopies()
      for (const each of held.landings.keys()) {
        if (source !== undefined && source !== each) continue
        const read = readings.get(each) ?? oneAtATime(() => this.readLandings(held, each))
        readings.set(each, read)
        void read()
      }
    }
    held.stop = observeChanges(
      signal => this.client.observe['observe-copies'](held.at, { signal }),
      {
        heard: frame => readAgain(frame?.source),
        behind: why => {
          held.behind = why
          this.told.tell()
        },
      },
      this.ports,
    )
    void readCopies()
  }

  private async readCopies(held: Held): Promise<void> {
    const now = await this.allOpen(held.at)
    held.copies = over(held.copies, now)
    if (held.copies.kind === 'read') {
      const known = new Set(held.copies.value.copies.map(({ copy }) => copy))
      for (const copy of held.looks.keys()) if (!known.has(copy)) held.looks.delete(copy)
    }
    this.told.tell()
  }

  /** Reads on while the page ends with one that is not closed: those come first. */
  private async allOpen(at: WorkspaceAt): Promise<Answered<ListedCopies>> {
    const copies: WorkspaceCopyBody[] = []
    let after: string | undefined
    for (let page = 1; ; page += 1) {
      const asked = { ...at, ...(after !== undefined && { after }) }
      const read = await answered<{
        copies: readonly WorkspaceCopyBody[]
        next: string | null
        support: Support
      }>(() => this.client['list-copies'](asked))
      if (read.kind !== 'read') return read
      const { next, support } = read.value
      copies.push(...read.value.copies)
      const last = copies.at(-1)
      if (next === null || page === PAGES || last === undefined || isClosed(last))
        return { ...read, value: { copies, support, more: next !== null } }
      after = next
    }
  }

  private async readLandings(held: Held, source: string): Promise<void> {
    const before = held.landings.get(source) ?? UNREAD
    const wanted = before.kind === 'read' ? before.value.landings.length : 0
    const landings: WorkspaceLandingBody[] = []
    let now: Answered<ListedLandings>
    let next: number | null = null
    do {
      now = await this.landingsPage(held.at, source, next)
      if (now.kind !== 'read') break
      landings.push(...now.value.landings)
      next = now.value.next
    } while (next !== null && landings.length < wanted)
    held.landings.set(
      source,
      over(before, now.kind === 'read' ? { ...now, value: { landings, next } } : now),
    )
    this.told.tell()
  }

  private landingsPage(
    at: WorkspaceAt,
    source: string,
    after: number | null,
  ): Promise<Answered<ListedLandings>> {
    return answered(() =>
      this.client['list-landings']({ ...at, source, ...(after !== null && { after }) }),
    )
  }
}

const keyOf = ({ tenant, workspace }: WorkspaceAt): string => JSON.stringify([tenant, workspace])
