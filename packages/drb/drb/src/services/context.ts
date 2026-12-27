import type { Outcome, Clock, ResourceKinds, DrbPorts } from '@omne-harness/drb-contract'
import type { Asker, Drb, DrbId, TenantId } from '@omne-harness/drb-contract'
import { askingOf, type Asking } from '../asking.ts'
import { unread } from '../outcome.ts'
import type { DrbStore, StoreRead } from '../store.ts'

export type DrbDependencies = Readonly<{
  store: DrbStore
  kinds: ResourceKinds
  /** The ports as they are adapted now: one that is not there answers basis unavailable. */
  ports: () => DrbPorts
  clock: Clock
  /** A new identity: never one that was used before. */
  mint: () => DrbId
  /** How long one answer of a resource kind may take. */
  kindTimeoutMs: number
}>

export type Live = Readonly<{ tenant: ReadonlyMap<DrbId, Drb>; asking: Asking }>

/** The member graph around these DRBs as far as it is not deleted: one that is asked after is named, or held by one that is. */
export async function graphOf(
  { store }: Pick<DrbDependencies, 'store'>,
  tenant: TenantId,
  ids: readonly DrbId[],
): Promise<StoreRead<ReadonlyMap<DrbId, Drb>>> {
  const read = await store.around(tenant, ids)
  if (read.kind === 'unavailable') return read
  const live = read.value.filter(drb => drb.life.state !== 'deleted')
  return { kind: 'read', value: new Map(live.map(drb => [drb.id, drb])) }
}

/** The graph around these DRBs with the resource protocol as this asker asks it. */
export async function liveOf(
  deps: DrbDependencies,
  asker: Asker,
  ids: readonly DrbId[],
): Promise<Outcome<Live>> {
  const read = await graphOf(deps, asker.tenant, ids)
  if (read.kind === 'unavailable') return unread(read)
  const tenant = read.value
  return {
    kind: 'done',
    value: { tenant, asking: askingOf(deps.kinds, asker, tenant, deps.kindTimeoutMs) },
  }
}

export const UNREAD = 'the DRB storage cannot be read now'
export const NO_PORT = (name: string) => `nothing adapts the port "${name}" of DRB now`

export type Tenanted = Readonly<{ tenant: TenantId }>
