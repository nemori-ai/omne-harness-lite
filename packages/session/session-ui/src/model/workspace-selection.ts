import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import type {
  AttachedHere,
  AttachedSource,
  ChangeAnswer,
  ChangeAsked,
  PlaceHere,
  Together,
} from './attached-here.ts'
import { Cells, OfferedChoices, type ChoicesView, type Listing } from './offered-choices.ts'
import { outcomeSentence, TENANT_UNREAD } from './notices.ts'
import type { KeptItem } from './place-memory.ts'
import { reasonText } from './resource-reasons.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-resource-selection' | 'select-resource'>
type Answer<K extends keyof Client> =
  | Awaited<ReturnType<Client[K]>>
  | Readonly<{ outcome: 'unavailable' }>
type Read = Extract<Answer<'read-resource-selection'>, { outcome: 'succeeded' }>['body']

export type WorkspaceTarget = Readonly<{ workspace: string; instance: string }>
export type SelectedResource = NonNullable<Read['resource']>
export type Unwritable = NonNullable<Read['unwritable']>
/** One instance a session may stand at: what a person reads for it, and where it is. One that could not be read has no instance. */
export type WorkspaceChoice = Readonly<{
  workspace: string
  label: string
  path: string | null
  note: string | null
}> &
  (
    | Readonly<{ selectable: true; instance: string }>
    | Readonly<{ selectable: false; instance: string | null }>
  )
/** What came of taking a directory as an instance. `registered`: a workspace was made for it. After `unknown`, the same request answers what came of it. */
export type ClaimedDirectory =
  | (Readonly<{ kind: 'claimed'; label: string; registered: boolean }> & WorkspaceTarget)
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unknown' }>
export type WorkspaceChoiceListing = Listing<WorkspaceChoice>
export type DrbChoice = Readonly<{
  drb: string
  label: string
  selectable: boolean
  note: string | null
}>
export type DrbChoiceListing = Listing<DrbChoice>

export interface WorkspaceChoiceSource {
  list(tenant: string): Promise<WorkspaceChoiceListing>
  claim?(tenant: string, directory: string, request: string): Promise<ClaimedDirectory>
  changed?(listener: () => void): () => void
}
export interface DrbChoiceSource {
  list(tenant: string): Promise<DrbChoiceListing>
  title(tenant: string, drb: string): Promise<string | null>
  changed?(listener: () => void): () => void
}
export interface WorkspaceChoiceHolder {
  attach(source: WorkspaceChoiceSource): () => void
}

export type WorkspaceSelectionView =
  | Readonly<{ kind: 'unread' }>
  | (Readonly<{ kind: 'read' }> & Omit<Read, 'revision'>)
  | Readonly<{ kind: 'unreadable'; reason: string }>

/** `absent`: nobody keeps what is attached. `one-only`: the server takes one place for a session, so there is only what it selects. */
export type AttachedHereView =
  | Readonly<{ kind: 'absent' | 'one-only' | 'unread' }>
  | Readonly<{ kind: 'read'; here: AttachedHere }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

const UNREAD = { kind: 'unread' } as const
const ABSENT = { kind: 'absent' } as const
const ONE_ONLY = { kind: 'one-only' } as const
export const NOT_SEVERAL = '这个服务端还不支持一个会话挂几个工作区'
const NOT_MARKED = '这个服务端还不支持只读地挂，也不支持只挂其中一个目录'

type Attached = NonNullable<Read['attached']>[number]
const isAt = ({ at }: PlaceHere, { workspace, instance, subdirectory }: Attached): boolean =>
  at?.workspace === workspace && at.instance === instance && at.subdirectory === subdirectory

/** Only Session knows what another mark keeps from being written. What it said is of `before`: it says nothing of a place that changed since. */
function writtenAs(
  here: AttachedHere,
  attached: readonly Attached[],
  before: AttachedHere | null = null,
): AttachedHere {
  const places = here.places.map(place => {
    const said = attached.find(each => isAt(place, each))
    const was = before?.places.find(({ key }) => key === place.key)
    const isSaid = was === undefined || was.readonly === place.readonly
    return said?.writable === false && isSaid ? { ...place, writable: false } : place
  })
  return { ...here, places }
}

const REREAD_EVERY_MS = 400
const now = (): number =>
  /* wall-clock: operation-timing -- How long ago something was read is a monotonic duration. */ performance.now()

const NOT_READ = { kind: 'unreadable', reason: '没有送达' } as const

export type SelectAnswer =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'refused'; text: string }>
  | Readonly<{ kind: 'changed' }>
  | Readonly<{ kind: 'unknown' }>

const DONE = { kind: 'done' } as const
const NO_SOURCE = { kind: 'refused', text: '这里只能选一个工作区' } as const
const refusal = (text: string) => ({ kind: 'refused', text }) as const

export function selectAnswer(answer: Answer<'select-resource'>): SelectAnswer {
  switch (answer.outcome) {
    case 'succeeded':
      return DONE
    case 'conflict':
      return { kind: 'changed' }
    case 'unknown':
    case 'uncertain':
      return { kind: 'unknown' }
    case 'invalid':
      return refusal(reasonText(answer.body.reason))
    case 'archived':
      return refusal('会话已归档')
    case 'frozen':
      return refusal('会话已冻结')
    case 'not-found':
      return refusal('找不到这个会话')
    case 'unavailable':
      return refusal('连不上服务')
    default:
      return refusal(outcomeSentence(answer.outcome).replace(/。$/u, ''))
  }
}

export type Offering<C> = Readonly<{
  choices(tenant: string): ChoicesView<C>
  subscribeChoices(tenant: string, listener: () => void): () => void
  loadChoices(tenant: string): Promise<void>
}>

const offeringOf = <C>(offered: OfferedChoices<C>): Offering<C> => ({
  choices: tenant => offered.choices(tenant),
  subscribeChoices: (tenant, listener) => offered.subscribe(tenant, listener),
  loadChoices: tenant => offered.load(tenant),
})

// Session is the authority on where a session works, the attached sources on what can be picked.
const selectedOf = (read: Read): WorkspaceSelectionView => {
  const { revision: _, ...selected } = read
  return { kind: 'read', ...selected }
}

export class WorkspaceSelectionStore implements WorkspaceChoiceHolder {
  private readonly selections = new Cells<WorkspaceSelectionView>(UNREAD)
  private readonly heres = new Cells<Exclude<AttachedHereView, { kind: 'absent' | 'one-only' }>>(
    UNREAD,
  )
  private started = 0
  private readonly readAt = new Map<string, number>()
  private readonly soon = new Set<string>()
  private readonly changing = new Map<string, number>()
  private readonly shown = {
    selections: new Map<string, number>(),
    heres: new Map<string, number>(),
  }
  private readonly offered = new OfferedChoices<WorkspaceChoice>()
  private readonly drbOffered = new OfferedChoices<DrbChoice>()
  private readonly titles = new Cells<string | null>(null)
  private drbSource: DrbChoiceSource | null = null
  readonly drbs: Offering<DrbChoice> = offeringOf(this.drbOffered)
  private readonly client: Client
  private source: WorkspaceChoiceSource | null = null
  private places: AttachedSource | null = null

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string, session: string): WorkspaceSelectionView {
    return this.selections.read(keyOf(tenant, session))
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    return this.selections.subscribe(keyOf(tenant, session), listener)
  }

  here(tenant: string, session: string): AttachedHereView {
    if (this.places === null) return ABSENT
    return this.isOneOnly() ? ONE_ONLY : this.heres.read(keyOf(tenant, session))
  }

  subscribeHere(tenant: string, session: string, listener: () => void): () => void {
    return this.heres.subscribe(keyOf(tenant, session), listener)
  }

  async load(tenant: string, session: string, kept?: AttachedHere): Promise<void> {
    const key = keyOf(tenant, session)
    const mine = (this.started += 1)
    this.readAt.set(key, now())
    const { places } = this
    const reading = this.isOneOnly()
      ? undefined
      : kept === undefined
        ? places?.read(tenant, session).catch(() => NOT_READ)
        : ({ kind: 'read', here: kept } as const)
    const owner = readTenantText(tenant)
    const answer =
      owner === undefined
        ? ({ outcome: 'invalid' } as const)
        : await notSent(() => this.client['read-resource-selection']({ tenant: owner, session }))
    const read = answer.outcome === 'succeeded' ? answer.body : null
    if (this.isLatest('selections', key, mine))
      this.selections.show(
        key,
        read === null ? { kind: 'unreadable', reason: answer.outcome } : selectedOf(read),
      )
    const here = await reading
    if (here === undefined || this.places !== places) return
    if (!this.isLatest('heres', key, mine)) return
    this.heres.show(
      key,
      here.kind === 'read'
        ? { kind: 'read', here: writtenAs(here.here, read?.attached ?? []) }
        : here,
    )
  }

  private isLatest(what: keyof typeof this.shown, key: string, mine: number): boolean {
    const shown = this.shown[what]
    if ((shown.get(key) ?? 0) > mine) return false
    shown.set(key, mine)
    return true
  }

  async change(tenant: string, session: string, asked: ChangeAsked): Promise<ChangeAnswer> {
    if (this.places === null) return NO_SOURCE
    const { places } = this
    const key = keyOf(tenant, session)
    const answer = await this.changed(key, () =>
      places.change(tenant, session, asked).catch((): ChangeAnswer => ({ kind: 'unknown' })),
    )
    const here = 'here' in answer ? answer.here : undefined
    if (here === undefined) await this.load(tenant, session)
    else {
      this.showNow(key, here)
      void this.load(tenant, session, here)
    }
    return answer
  }

  private async changed<T>(key: string, run: () => Promise<T>): Promise<T> {
    this.changing.set(key, (this.changing.get(key) ?? 0) + 1)
    const answer = await run()
    this.changing.set(key, (this.changing.get(key) ?? 1) - 1)
    return answer
  }

  private showNow(key: string, here: AttachedHere): void {
    const [was, view] = [this.heres.read(key), this.selections.read(key)]
    const said = view.kind === 'read' ? (view.attached ?? []) : []
    this.isLatest('heres', key, (this.started += 1))
    const before = was.kind === 'read' ? was.here : null
    this.heres.show(key, { kind: 'read', here: writtenAs(here, said, before) })
  }

  /** Reads again because something may have changed. What is said close together is read once, and what a change of this page brings about is read after it. */
  refresh(tenant: string, session: string): void {
    const key = keyOf(tenant, session)
    if (this.soon.has(key)) return
    const isChanging = (this.changing.get(key) ?? 0) > 0
    const wait = (this.readAt.get(key) ?? Number.NEGATIVE_INFINITY) + REREAD_EVERY_MS - now()
    if (!isChanging && wait <= 0) return void this.load(tenant, session)
    this.soon.add(key)
    setTimeout(
      () => {
        this.soon.delete(key)
        if (this.selections.watched().includes(key)) this.refresh(tenant, session)
      },
      Math.max(wait, isChanging ? REREAD_EVERY_MS : 0),
    )
  }

  isOneOnly(): boolean {
    return this.places?.several?.() === false
  }

  canStartWithSeveral(): boolean {
    return this.places?.forNew !== undefined && !this.isOneOnly()
  }

  async together(
    tenant: string,
    createCallId: string,
    items: readonly KeptItem[],
  ): Promise<Together> {
    const isOneOnly = this.isOneOnly()
    const asked = isOneOnly ? undefined : this.places?.forNew?.(tenant, createCallId, items)
    if (asked === undefined) {
      const old = items.length > 1 ? NOT_SEVERAL : NOT_MARKED
      const text = isOneOnly ? old : '现在开新会话只能带一个能写的工作区'
      const others = items.map((_, at) => ({ at, reason: text, untold: false }))
      return { kind: 'refused', places: items.length > 1 ? others.slice(1) : others, text }
    }
    return asked.catch(() => ({ kind: 'unknown' }) as const)
  }

  attachPlaces(source: AttachedSource): () => void {
    this.replacePlaces(source)
    return () => {
      if (this.places === source) this.replacePlaces(null)
    }
  }

  watchHere(tenant: string, listener: () => void): () => void {
    return this.places?.watch(tenant, listener) ?? (() => undefined)
  }

  async select(
    tenant: string,
    session: string,
    resource: SelectedResource | null,
    request: string,
    frees: readonly string[] = [],
    emptied = false,
  ): Promise<SelectAnswer> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return refusal(TENANT_UNREAD)
    const view = this.read(tenant, session)
    const seen =
      view.kind === 'read'
        ? { seen: { resource: view.resource, emptied: view.emptied === true } }
        : {}
    const answer = await this.changed(keyOf(tenant, session), () =>
      notSent(() =>
        this.client['select-resource']({
          tenant: owner,
          session,
          controlId: request,
          resource,
          ...seen,
          ...(frees.length === 0 ? {} : { frees }),
          ...(emptied ? { emptied } : {}),
        }),
      ),
    )
    await this.load(tenant, session)
    return selectAnswer(answer)
  }

  claimer(): NonNullable<WorkspaceChoiceSource['claim']> | null {
    const source = this.source
    return source?.claim?.bind(source) ?? null
  }

  choices(tenant: string): ChoicesView<WorkspaceChoice> {
    return this.offered.choices(tenant)
  }

  subscribeChoices(tenant: string, listener: () => void): () => void {
    return this.offered.subscribe(tenant, listener)
  }

  loadChoices(tenant: string): Promise<void> {
    return this.offered.load(tenant)
  }

  attach(source: WorkspaceChoiceSource): () => void {
    this.source = source
    const detach = this.offered.attach(source, () => this.reread())
    return () => {
      detach()
      if (this.source === source) this.source = null
    }
  }

  drbTitle(tenant: string, drb: string): string | null {
    return this.titles.read(keyOf(tenant, drb))
  }

  subscribeDrbTitle(tenant: string, drb: string, listener: () => void): () => void {
    return this.titles.subscribe(keyOf(tenant, drb), listener)
  }

  async loadDrbTitle(tenant: string, drb: string): Promise<void> {
    const source = this.drbSource
    if (source === null) return
    const title = await source.title(tenant, drb).catch(() => null)
    if (this.drbSource === source) this.titles.show(keyOf(tenant, drb), title)
  }

  attachDrbs(source: DrbChoiceSource): () => void {
    this.drbSource = source
    this.retitle()
    const detach = this.drbOffered.attach(source, () => {
      this.reread()
      for (const key of this.titles.watched()) {
        const [tenant, drb] = JSON.parse(key) as [string, string]
        void this.loadDrbTitle(tenant, drb)
      }
    })
    return () => {
      detach()
      if (this.drbSource !== source) return
      this.drbSource = null
      this.retitle()
    }
  }

  private replacePlaces(source: AttachedSource | null): void {
    this.places = source
    for (const key of this.heres.keys()) this.heres.show(key, UNREAD)
    this.reread()
  }

  private reread(): void {
    for (const key of this.selections.watched()) {
      const [tenant, session] = JSON.parse(key) as [string, string]
      void this.load(tenant, session)
    }
  }

  private retitle(): void {
    for (const key of this.titles.keys()) {
      this.titles.show(key, null)
      const [tenant, drb] = JSON.parse(key) as [string, string]
      void this.loadDrbTitle(tenant, drb)
    }
  }
}

const keyOf = (tenant: string, session: string): string => JSON.stringify([tenant, session])
