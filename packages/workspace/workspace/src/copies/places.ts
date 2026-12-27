import { tenantCodec, workspaceCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  decide,
  standingOf,
  type Checkout,
  type DirectoryKind,
  type InstanceAt,
  type InstanceId,
  type ManagementType,
} from '@omne-harness/workspace-contract'
import type { WorkspaceDependencies } from '../dependencies.ts'
import { inspect } from '../gate.ts'
import type { Root } from '../instance-place.ts'
import { Hindered, readIn } from './trouble.ts'

export type Place = Readonly<{
  at: InstanceAt
  root: Root
  as: DirectoryKind
  checkout: Checkout | null
  type: ManagementType
}>

export type PlaceFound =
  | Readonly<{ kind: 'place'; place: Place }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'gone'; reason: string }>

export type Places = Readonly<{
  find(tenant: string, workspace: string, instance: InstanceId): Promise<PlaceFound>
}>

export function tenantOf(text: string): TenantId {
  const parsed = tenantCodec.parse(text)
  if (!parsed.ok) throw new Error('a tenant that is on record is none')
  return parsed.value
}

export function workspaceOf(text: string) {
  const parsed = workspaceCodec.parse(text)
  if (!parsed.ok) throw new Error('a workspace that is on record is none')
  return parsed.value
}

/** Where an instance is now, for work that goes on for a tenant while nobody of it is there: every rule is asked again. */
export function createPlaces(
  deps: Pick<WorkspaceDependencies<never>, 'store' | 'types'> &
    Readonly<{ authority: Pick<WorkspaceDependencies<never>['authority'], 'isTenant'> }>,
): Places {
  return {
    async find(tenant, workspace, instance) {
      const asker = tenantOf(tenant)
      const member = await deps.authority.isTenant(asker).catch(() => 'unavailable' as const)
      if (member === 'unavailable') throw new Hindered('now', 'standing')
      const state = readIn(await deps.store.state(tenant, workspace))
      if (member === 'not-member' || state === null) return { kind: 'not-permitted' }
      if (decide(standingOf(state.relation), 'attach') !== 'allow') return { kind: 'not-permitted' }
      const record = state.instances.find(each => each.instance === instance)
      if (record === undefined) return { kind: 'gone', reason: 'dissociated' }
      const type = deps.types.named(state.workspace.type, asker)
      if (type === null) throw new Hindered('now', 'type-not-contributed')
      const inspection = await inspect(type, record.material)
      if ('unavailable' in inspection) throw new Hindered('now', inspection.unavailable)
      if ('refused' in inspection) return { kind: 'gone', reason: inspection.refused }
      const { directory, rootIdentity } = inspection.ok
      if (rootIdentity === undefined) throw new Hindered('now', 'root-identity')
      const checkout = (await type.checkout?.(directory)) ?? null
      if (checkout !== null && 'unavailable' in checkout)
        throw new Hindered('now', checkout.unavailable)
      if (checkout !== null && 'refused' in checkout)
        return { kind: 'gone', reason: checkout.refused }
      return {
        kind: 'place',
        place: {
          at: { workspace: workspaceOf(workspace), instance },
          root: { tenant: asker, root: directory, rootIdentity },
          as: checkout === null ? 'plain' : 'working-copy',
          checkout: checkout?.ok ?? null,
          type,
        },
      }
    },
  }
}
