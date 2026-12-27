import type { TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceCopyBody,
  WorkspaceCopyLookedBody,
  WorkspaceLandingReadBody,
  WorkspaceProtocol,
  WorkspaceViewBody,
} from '@omne-harness/workspace-protocol'
import { CopyLooks } from './copy-looks.ts'
import { isClosed, isUnderWay } from './copy-stages.ts'
import { LandingsRead, type ListedLandings } from './landings-read.ts'
import { Listeners } from './listeners.ts'
import { browserPorts, observeChanges, type ObservingPorts } from './observing.ts'
import { oneAtATime } from './one-at-a-time.ts'
import { directoryName } from './words.ts'
import { answered, over, UNREAD, type Answered, type Reading } from './reading.ts'

export type CopiesClient = Pick<
  ClientOf<WorkspaceProtocol>,
  'list-copies' | 'look-at-copy' | 'list-landings' | 'read-landing' | 'describe' | 'observe'
>
export type WorkspaceAt = Readonly<{ tenant: TenantId; workspace: string }>
type Support = Readonly<{ kind: 'supported' }> | Readonly<{ kind: 'unsupported'; reason: string }>

export type ListedCopies = Readonly<{
  copies: readonly WorkspaceCopyBody[]
  support: Support
  more: boolean
}>
const PAGES = 4
const WORKSPACES_KEPT = 20
const LOOK_AGAIN_MS = 10_000
const isWindowShown = (): boolean =>
  typeof document === 'undefined' || document.visibilityState !== 'hidden'

type Held = {
  readonly at: WorkspaceAt
  copies: Reading<ListedCopies>
  readonly readCopies: () => Promise<void>
  readonly landings: Map<string, LandingsRead>
  readonly looks: CopyLooks
  readonly names: Map<string, string | null>
  watchers: number
  behind: string | null
  stop: () => void
}

/** The copies of the workspaces somebody looks at now, and what landed of them. What was read of a workspace nobody
 *  looks at any more is kept for the next look, of the last twenty. */
export class CopiesBook {
  readonly told = new Listeners()
  private readonly held = new Map<string, Held>()
  private readonly client: CopiesClient
  private readonly ports: ObservingPorts

  constructor(client: CopiesClient, ports: ObservingPorts = browserPorts) {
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
    return this.held.get(keyOf(at))?.landings.get(source)?.now ?? UNREAD
  }

  look(at: WorkspaceAt, copy: WorkspaceCopyBody): Reading<WorkspaceCopyLookedBody> {
    const held = this.held.get(keyOf(at))
    return held === undefined || held.watchers === 0 ? UNREAD : held.looks.of(copy)
  }

  nameOf(at: WorkspaceAt, instance: string): string | null {
    const held = this.held.get(keyOf(at))
    if (held === undefined) return null
    const known = held.names.get(instance)
    if (known === undefined) {
      held.names.set(instance, null)
      void this.readNames(held)
    }
    return known ?? null
  }

  readLanding(at: WorkspaceAt, landing: string): Promise<Answered<WorkspaceLandingReadBody>> {
    return answered(() => this.client['read-landing']({ ...at, landing }))
  }

  /** Reads and hears of the workspace until what it gives back is called; `source`: its landings too. */
  watch(at: WorkspaceAt, source?: string): () => void {
    const held = this.open(at)
    held.watchers += 1
    held.looks.allOld()
    for (const [each, name] of held.names) if (name === null) held.names.delete(each)
    if (source !== undefined && !held.landings.has(source)) {
      const landings = new LandingsRead(
        after =>
          answered(() =>
            this.client['list-landings']({ ...held.at, source, ...(after !== null && { after }) }),
          ),
        () => this.told.tell(),
      )
      held.landings.set(source, landings)
      void landings.again()
    }
    if (held.copies.kind === 'read') this.told.tell()
    let isOver = false
    return () => {
      if (isOver) return
      isOver = true
      held.watchers -= 1
      if (held.watchers === 0) held.stop()
    }
  }

  async readCopiesAgain(at: WorkspaceAt): Promise<void> {
    await this.held.get(keyOf(at))?.readCopies()
  }

  async readAgain(at: WorkspaceAt, source: string): Promise<void> {
    await this.held.get(keyOf(at))?.landings.get(source)?.again()
  }

  async readMore(at: WorkspaceAt, source: string): Promise<void> {
    await this.held.get(keyOf(at))?.landings.get(source)?.more()
  }

  private open(at: WorkspaceAt): Held {
    const key = keyOf(at)
    const known = this.held.get(key)
    if (known !== undefined && known.watchers > 0) return known
    const held = known ?? this.hold({ tenant: at.tenant, workspace: at.workspace })
    this.held.delete(key)
    this.held.set(key, held)
    this.forgetOldest()
    this.observe(held)
    return held
  }

  /** Everything read of one workspace is read by turns, also by one who left and came back meanwhile. */
  private hold(at: WorkspaceAt): Held {
    const held: Held = {
      at,
      copies: UNREAD,
      readCopies: oneAtATime(() => this.readCopies(held)),
      landings: new Map(),
      looks: new CopyLooks(
        copy => answered(() => this.client['look-at-copy']({ ...at, copy })),
        () => this.told.tell(),
      ),
      names: new Map(),
      watchers: 0,
      behind: null,
      stop: () => undefined,
    }
    return held
  }

  private forgetOldest(): void {
    for (const [key, { watchers }] of this.held) {
      if (this.held.size <= WORKSPACES_KEPT) return
      if (watchers === 0) this.held.delete(key)
    }
  }

  private observe(held: Held): void {
    const readAgain = (source: string | undefined): void => {
      held.looks.allOld()
      void held.readCopies()
      for (const [each, landings] of held.landings)
        if (source === undefined || source === each) void landings.again()
    }
    let cancelLook: () => void = () => undefined
    const lookAgain = (): void => {
      cancelLook = this.ports.after(LOOK_AGAIN_MS, () => {
        lookAgain()
        if (!isWindowShown()) return
        if (held.looks.timePassed()) this.told.tell()
        if (isAnyUnderWay(held.copies)) void held.readCopies()
      })
    }
    lookAgain()
    const stopHearing = observeChanges(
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
    held.stop = () => {
      cancelLook()
      stopHearing()
    }
    void held.readCopies()
  }

  private async readCopies(held: Held): Promise<void> {
    held.copies = over(held.copies, await this.allOpen(held.at))
    if (held.copies.kind === 'read')
      held.looks.keepOnly(new Set(held.copies.value.copies.map(({ copy }) => copy)))
    this.told.tell()
  }

  private async readNames(held: Held): Promise<void> {
    const read = await answered<WorkspaceViewBody>(() => this.client.describe(held.at))
    if (read.kind !== 'read') return
    for (const { instance, address } of read.value.instances)
      held.names.set(instance, directoryName(address))
    this.told.tell()
  }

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
}

/** Whose a copy is, and that its round is over, come from its session, and nothing is heard of that. */
const isAnyUnderWay = (copies: Reading<ListedCopies>): boolean =>
  copies.kind === 'read' && copies.value.copies.some(isUnderWay)

const keyOf = ({ tenant, workspace }: WorkspaceAt): string => JSON.stringify([tenant, workspace])
