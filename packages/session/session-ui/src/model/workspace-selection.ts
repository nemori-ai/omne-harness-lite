import { readTenantText } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { SessionProtocol } from '@omne-harness/session-protocol'
import { Cells, OfferedChoices, type ChoicesView, type Listing } from './offered-choices.ts'
import { refused, TENANT_UNREAD } from './notices.ts'
import { notSent } from './session-driver.ts'

type Client = Pick<ClientOf<SessionProtocol>, 'read-resource-selection' | 'select-resource'>
type Answer<K extends keyof Client> =
  | Awaited<ReturnType<Client[K]>>
  | Readonly<{ outcome: 'unavailable' }>
type Read = Extract<Answer<'read-resource-selection'>, { outcome: 'succeeded' }>['body']

export type WorkspaceTarget = Readonly<{ workspace: string; instance: string }>
export type SelectedResource = NonNullable<Read['resource']>
/** One instance a session may stand at; the label is what a person reads for it. */
export type WorkspaceChoice = WorkspaceTarget &
  Readonly<{ label: string; selectable: boolean; note: string | null }>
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

export function selectText(answer: Answer<'select-resource'>): string | null {
  switch (answer.outcome) {
    case 'succeeded':
      return null
    case 'invalid':
      return `没有换：${reasonText(answer.body.reason)}`
    case 'archived':
      return '没有换：会话已归档'
    case 'frozen':
      return '没有换：会话已冻结'
    case 'unknown':
      return '不知道换没换成，以现在显示的为准'
    case 'unavailable':
      return '连不上服务，没有换'
    default:
      return refused(answer.outcome, '没有换成：').text
  }
}

/** The instance a session stands at; null when it stands at none, or at a DRB. */
export const workspaceAt = (resource: Read['resource']): WorkspaceTarget | null =>
  resource?.kind === 'workspace'
    ? { workspace: resource.workspace, instance: resource.instance }
    : null

export const sameTarget = (a: WorkspaceTarget | null, b: WorkspaceTarget | null): boolean =>
  a === null || b === null ? a === b : a.workspace === b.workspace && a.instance === b.instance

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
  private readonly newId: () => string

  constructor(client: Client, newId: () => string = () => crypto.randomUUID()) {
    this.client = client
    this.newId = newId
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
  ): Promise<string | null> {
    const owner = readTenantText(tenant)
    if (owner === undefined) return `没有送达：${TENANT_UNREAD}`
    const answer = await notSent(() =>
      this.client['select-resource']({ tenant: owner, session, controlId: this.newId(), resource }),
    )
    await this.load(tenant, session)
    return selectText(answer)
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
    return this.offered.attach(source, () => this.reread())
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
