import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { Cells, OfferedChoices, type ChoicesView, type Listing } from './offered-choices.ts'
import { outcomeSentence, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-resource-selection' | 'select-resource'>
type Answer<K extends keyof Client> =
  | Awaited<ReturnType<Client[K]>>
  | Readonly<{ outcome: 'unavailable' }>
type Read = Extract<Answer<'read-resource-selection'>, { outcome: 'succeeded' }>['body']

export type WorkspaceTarget = Readonly<{ workspace: string; instance: string }>
export type SelectedResource = NonNullable<Read['resource']>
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

/** What the session interface needs from whoever lists workspaces. It does not know who that is. */
export interface WorkspaceChoiceSource {
  list(tenant: string): Promise<WorkspaceChoiceListing>
  claim?(tenant: string, directory: string, request: string): Promise<ClaimedDirectory>
  /** Calls the listener when the lists may have changed, so they are read again; returns how to stop. */
  changed?(listener: () => void): () => void
}
export interface DrbChoiceSource {
  list(tenant: string): Promise<DrbChoiceListing>
  title(tenant: string, drb: string): Promise<string | null>
  changed?(listener: () => void): () => void
}
/** Where the application assembly hands a list of workspaces to the session interface. */
export interface WorkspaceChoiceHolder {
  attach(source: WorkspaceChoiceSource): () => void
}

export type WorkspaceSelectionView =
  | Readonly<{ kind: 'unread' }>
  | (Readonly<{ kind: 'read' }> & Read)
  | Readonly<{ kind: 'unreadable'; reason: string }>

const UNREAD = { kind: 'unread' } as const

const REASONS: Readonly<Record<string, string>> = {
  'not-permitted': '没有在这个工作区里工作的权限',
  'instance-unavailable': '这个实例现在用不了',
  'not-in-use': '这份 DRB 不在用',
}

export const reasonText = (reason: string): string => REASONS[reason] ?? '现在用不了'

export type SelectAnswer =
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'refused'; text: string }>
  | Readonly<{ kind: 'changed' }>
  | Readonly<{ kind: 'unknown' }>

const DONE = { kind: 'done' } as const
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
export class WorkspaceSelectionStore implements WorkspaceChoiceHolder {
  private readonly selections = new Cells<WorkspaceSelectionView>(UNREAD)
  private readonly offered = new OfferedChoices<WorkspaceChoice>()
  private readonly drbOffered = new OfferedChoices<DrbChoice>()
  private readonly titles = new Cells<string | null>(null)
  private drbSource: DrbChoiceSource | null = null
  readonly drbs: Offering<DrbChoice> = offeringOf(this.drbOffered)
  private readonly client: Client
  private source: WorkspaceChoiceSource | null = null

  constructor(client: Client) {
    this.client = client
  }

  read(tenant: string, session: string): WorkspaceSelectionView {
    return this.selections.read(keyOf(tenant, session))
  }

  subscribe(tenant: string, session: string, listener: () => void): () => void {
    return this.selections.subscribe(keyOf(tenant, session), listener)
  }

  async load(tenant: string, session: string): Promise<void> {
    const owner = readTenantText(tenant)
    const answer =
      owner === undefined
        ? ({ outcome: 'invalid' } as const)
        : await notSent(() => this.client['read-resource-selection']({ tenant: owner, session }))
    this.selections.show(
      keyOf(tenant, session),
      answer.outcome === 'succeeded'
        ? { kind: 'read', ...answer.body }
        : { kind: 'unreadable', reason: answer.outcome },
    )
  }

  async select(
    tenant: string,
    session: string,
    resource: SelectedResource | null,
    request: string,
  ): Promise<SelectAnswer> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return refusal(TENANT_UNREAD)
    const view = this.read(tenant, session)
    const seen =
      view.kind === 'read'
        ? { seen: { resource: view.resource, emptied: view.emptied === true } }
        : {}
    const answer = await notSent(() =>
      this.client['select-resource']({
        tenant: owner,
        session,
        controlId: request,
        resource,
        ...seen,
      }),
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
