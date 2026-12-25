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
