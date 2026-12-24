import { encodeTenantText, readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceInstanceBody,
  WorkspaceProtocol,
  WorkspaceViewBody,
} from '@omne-harness/workspace-protocol'
import type { PlaceChoice } from './elsewhere-ask.ts'
import { availabilityText, directoryName, readRefusal } from './words.ts'

type Client = Pick<ClientOf<WorkspaceProtocol>, 'list' | 'describe'>

/** One instance a session may stand at: the workspace, the instance, and what a person reads. */
export type WorkspaceChoice = Readonly<{
  workspace: string
  instance: string
  label: string
  selectable: boolean
  note: string | null
}>

export type WorkspaceChoiceListing =
  | Readonly<{ kind: 'listed'; choices: readonly WorkspaceChoice[] }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** The instances a tenant can work in, for whoever shows a choice of them. */
export interface WorkspaceChoices {
  list(tenant: string): Promise<WorkspaceChoiceListing>
  /** Calls the listener when this client changed the workspaces; returns how to stop. */
  changed(listener: () => void): () => void
}

const noteOf = (availability: WorkspaceInstanceBody['availability']): string | null =>
  availability.kind === 'available' ? null : availabilityText(availability)

const choicesOf = (view: WorkspaceViewBody): readonly WorkspaceChoice[] =>
  view.instances.map(instance => ({
    workspace: view.workspace,
    instance: instance.instance,
    label: instance.address,
    selectable: instance.availability.kind === 'available',
    note: noteOf(instance.availability),
  }))

// Named as the workspaces page names them; two that would read the same keep their whole directory.
function named(choices: readonly WorkspaceChoice[]): readonly WorkspaceChoice[] {
  const names = choices.map(choice => directoryName(choice.label))
  return choices.map((choice, at) =>
    names.indexOf(names[at]!) === names.lastIndexOf(names[at]!)
      ? { ...choice, label: names[at]! }
      : choice,
  )
}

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

// Each workspace is described to learn its instances; one that cannot be read leaves no list.
export function createWorkspaceChoices(client: Client): WorkspaceChoices & { touch(): void } {
  const listeners = new Set<() => void>()
  return {
    changed(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    touch() {
      for (const listener of listeners) listener()
    },
    async list(tenant) {
      const owner = readTenantText(tenant)
      if (owner === undefined) return unavailable('读不出当前账户')
      try {
        const listed = await client.list({ tenant: owner })
        if (listed.outcome !== 'succeeded') return unavailable(readRefusal(listed.outcome))
        const choices: WorkspaceChoice[] = []
        for (const { workspace } of listed.body.workspaces) {
          const described = await client.describe({ tenant: owner, workspace })
          if (described.outcome !== 'succeeded') return unavailable(readRefusal(described.outcome))
          choices.push(...choicesOf(described.body))
        }
        return { kind: 'listed', choices: named(choices) }
      } catch {
        return unavailable('连不上服务')
      }
    },
  }
}
