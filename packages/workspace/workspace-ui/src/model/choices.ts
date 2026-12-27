import { encodeTenantText, readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceInstanceBody,
  WorkspaceProtocol,
  WorkspaceViewBody,
} from '@omne-harness/workspace-protocol'
import type { PlaceChoice } from './elsewhere-ask.ts'
import { availabilityText, directoryName, isNoCopy, readRefusal, REASONS } from './words.ts'

type Client = Pick<ClientOf<WorkspaceProtocol>, 'claim' | 'describe' | 'list'>

/** One instance a session may stand at: the workspace, the instance, what a person reads for it and where it is. One that cannot be read has no instance to pick. */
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

export type WorkspaceChoiceListing =
  | Readonly<{ kind: 'listed'; choices: readonly WorkspaceChoice[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What came of taking a directory as an instance. `registered`: a workspace was made for it. After `unknown`, the same request answers what came of it. */
export type ClaimedDirectory =
  | Readonly<{
      kind: 'claimed'
      workspace: string
      instance: string
      label: string
      registered: boolean
    }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'unknown' }>

/** The instances a tenant can work in, for whoever shows a choice of them. */
export interface WorkspaceChoices {
  list(tenant: string): Promise<WorkspaceChoiceListing>
  claim(tenant: string, directory: string, request: string): Promise<ClaimedDirectory>
  /** Calls the listener when this client changed the workspaces; returns how to stop. */
  changed(listener: () => void): () => void
}

const noteOf = (availability: WorkspaceInstanceBody['availability']): string | null =>
  availability.kind === 'available' ? null : availabilityText(availability)

const choicesOf = (view: WorkspaceViewBody): readonly WorkspaceChoice[] =>
  view.instances.filter(isNoCopy).map(({ instance, address, availability }) => ({
    workspace: view.workspace,
    instance,
    label: directoryName(address),
    path: address,
    selectable: availability.kind === 'available',
    note: noteOf(availability),
  }))

const unread = (workspace: string, reason: string): WorkspaceChoice => ({
  workspace,
  instance: null,
  label: '读不出的工作区',
  path: null,
  selectable: false,
  note: reason,
})

const byName = (one: WorkspaceChoice, other: WorkspaceChoice): number =>
  one.label.localeCompare(other.label) || (one.path ?? '').localeCompare(other.path ?? '')

/** Where a file can be put: every instance the tenant can work in now. */
export async function writablePlaces(
  { list }: Pick<WorkspaceChoices, 'list'>,
  tenant: TenantId,
): Promise<readonly PlaceChoice[]> {
  const listed = await list(encodeTenantText(tenant))
  if (listed.kind !== 'listed') return []
  return listed.choices.flatMap(({ workspace, instance, label, selectable }) =>
    selectable ? [{ at: { tenant, workspace, instance }, label }] : [],
  )
}

const unavailable = (reason: string) => ({ kind: 'unavailable', reason }) as const

const DOWN = '连不上服务'
const NO_ACCOUNT = '读不出当前账户'

/** The instances of one workspace. One that cannot be read is listed as that; one that went away meanwhile is not. */
async function describedBy(
  client: Client,
  tenant: TenantId,
  workspace: string,
): Promise<readonly WorkspaceChoice[]> {
  try {
    const described = await client.describe({ tenant, workspace })
    if (described.outcome === 'succeeded') return choicesOf(described.body)
    if (described.outcome === 'not-found') return []
    return [unread(workspace, readRefusal(described.outcome))]
  } catch {
    return [unread(workspace, DOWN)]
  }
}

const refused = (reason: string) => ({ kind: 'refused', reason }) as const

async function claimedBy(
  client: Client,
  body: Parameters<Client['claim']>[0],
): Promise<ClaimedDirectory> {
  const answer = await client.claim(body).catch(() => null)
  if (answer === null) return refused(DOWN)
  switch (answer.outcome) {
    case 'succeeded':
    case 'no-change': {
      const { workspace, instance, by } = answer.body
      const label = directoryName(body.address)
      return { kind: 'claimed', workspace, instance, label, registered: by === 'registered' }
    }
    case 'invalid':
      return refused(REASONS[answer.body.reason] ?? '服务端没有接受这个目录')
    case 'conflict':
      return refused('刚好有别的改动，再试一次')
    case 'unknown':
    case 'uncertain':
      return { kind: 'unknown' }
    case 'denied':
      return refused('没有权限登记目录')
    default:
      return refused(readRefusal(answer.outcome))
  }
}

export function createWorkspaceChoices(client: Client): WorkspaceChoices & { touch(): void } {
  const listeners = new Set<() => void>()
  const touch = (): void => {
    for (const listener of listeners) listener()
  }
  return {
    changed(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    touch,
    async list(tenant) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return unavailable(NO_ACCOUNT)
      const listed = await client.list({ tenant: owner }).catch(() => null)
      if (listed === null) return unavailable(DOWN)
      if (listed.outcome !== 'succeeded') return unavailable(readRefusal(listed.outcome))
      const each = listed.body.workspaces.map(({ workspace }) =>
        describedBy(client, owner, workspace),
      )
      return { kind: 'listed', choices: (await Promise.all(each)).flat().sort(byName) }
    },
    async claim(tenant, directory, request) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return refused(NO_ACCOUNT)
      const claimed = await claimedBy(client, {
        tenant: owner,
        operation: request,
        address: directory,
      })
      if (claimed.kind === 'claimed') touch()
      return claimed
    },
  }
}
