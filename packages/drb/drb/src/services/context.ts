import type {
  Outcome,
  Clock,
  ConsumerLine,
  PortRead,
  Recipient,
  ResourceKinds,
  DrbPorts,
} from '@omne-harness/drb-contract'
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

export async function lineOf(
  deps: DrbDependencies,
  tenant: TenantId,
  consumer: string,
): Promise<PortRead<ConsumerLine>> {
  const { consumers } = deps.ports()
  return consumers === undefined
    ? { kind: 'unavailable', reason: NO_PORT('consumers') }
    : consumers.lineOf(tenant, consumer)
}

/** The recipient as DRB keeps it: a session by the line of its work. */
export async function keptRecipient(
  deps: DrbDependencies,
  tenant: TenantId,
  recipient: Recipient,
): Promise<PortRead<Recipient>> {
  if (recipient.kind === 'person') return { kind: 'read', value: recipient }
  const at = await lineOf(deps, tenant, recipient.consumer)
  return at.kind === 'read'
    ? { kind: 'read', value: { kind: 'session', consumer: at.value.line } }
    : at
}

export type Tenanted = Readonly<{ tenant: TenantId }>
