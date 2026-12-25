import type { Outcome, Clock, ResourceKinds, DrbPorts } from '@omne-harness/drb-contract'
import type { Asker, Drb, DrbId, TenantId } from '@omne-harness/drb-contract'
import { askingOf, type Asking } from '../asking.ts'
import { unread } from '../outcome.ts'
import type { DrbStore } from '../store.ts'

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

/** The DRBs of the tenant that are not deleted, with the resource protocol as this asker asks it. */
export async function liveOf(deps: DrbDependencies, asker: Asker): Promise<Outcome<Live>> {
  const read = await deps.store.live(asker.tenant)
  if (read.kind === 'unavailable') return unread(read)
  const tenant = new Map(read.value.map(drb => [drb.id, drb]))
  return {
    kind: 'done',
    value: { tenant, asking: askingOf(deps.kinds, asker, tenant, deps.kindTimeoutMs) },
  }
}

export const UNREAD = 'the DRB storage cannot be read now'
export const NO_PORT = (name: string) => `nothing adapts the port "${name}" of DRB now`
export type Tenanted = Readonly<{ tenant: TenantId }>
