import {
  deadlineOf,
  hostDecision,
  remindable,
  tieredDefaults,
  tieredKind,
  TIERED_KIND,
  type AttentionStrategy,
  type BoxEntry,
  type Destination,
  type Due,
  type Instant,
  type PendingNotification,
  type RecipientRef,
  type SendIdentity,
  type StrategyAnswer,
  type StrategyKind,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { StrategyOf } from './ports.ts'
import type { NotificationStrategies } from './registries.ts'
import type { NotificationStore } from './store.ts'

/** Which of today's two plannings the host lets run for one recipient; null lets both run as without a strategy. */
export type Gate = Readonly<{
  strong(destination: Destination): readonly SendIdentity[]
  beats(destination: Destination): readonly Batched[]
  lookAt: Instant | null
}> | null

export type GateInput = Readonly<{
  store: NotificationStore
  strategies: NotificationStrategies | undefined
  strategyOf: StrategyOf | undefined
  tenant: TenantId
  now: Instant
  recipient: RecipientRef
  destinations: readonly Destination[]
  beatMinutes: number | null
  box: readonly BoxEntry[] | null
}>

const ZERO = new Date(0).toISOString() as Instant
const FAR = new Date(Date.UTC(9999, 0, 1)).toISOString() as Instant
const earlier = (instant: Instant): Instant =>
  new Date(Date.parse(instant) - 1).toISOString() as Instant

function kindFor(input: GateInput): Readonly<{
  strategy: AttentionStrategy
  kind: StrategyKind
  params: unknown
}> {
  const defaults = tieredDefaults(input.beatMinutes)
  const fallback = { kind: TIERED_KIND, params: defaults, revision: 0, since: ZERO }
  const strategy = input.strategyOf?.(input.tenant, input.recipient) ?? fallback
  const found = input.strategies?.lookup(strategy.kind, input.tenant)
  return found?.kind === 'registered'
    ? { strategy, kind: found.strategy, params: strategy.params }
    : { strategy: { ...strategy, since: ZERO }, kind: tieredKind, params: defaults }
}

const idOf = (identity: SendIdentity) => JSON.stringify([identity.source, identity.eventId])

function pendingOf(
  entry: BoxEntry,
  remindedAt: Instant | null,
): Omit<PendingNotification, 'batch'> {
  return {
    id: idOf(entry.identity),
    level: entry.level,
    source: entry.source,
    type: entry.type,
    attributes: {},
    acceptedAt: entry.acceptedAt,
    replaceKey: entry.replaceKey,
    named: entry.cause.kind === 'named',
    remindedAt,
  }
}

export type Batched = Readonly<{ key: string | null; members: readonly SendIdentity[] }>
const RECENT = 16

/** When each of the rest was last in a unit; one older than every cursor and not in the index was, just before it arrived. */
async function lastUnits(input: GateInput, rest: readonly BoxEntry[]) {
  const identities = rest.map(entry => entry.identity)
  const read = await input.store.attention(input.tenant, input.recipient, identities, RECENT)
  if (read.kind === 'unavailable') return null
  const floor = Math.min(...input.destinations.map(destination => destination.strongCursor))
  const remindedAt = rest.map((entry, at) => {
    const known = read.value.lastUnitAt[at] ?? null
    if (known !== null) return known
    // A strong one that is not pending strong was quiet or in a strong unit: never a first time.
    const old = entry.level === 'strong' || entry.sequence <= floor
    return old ? earlier(entry.acceptedAt) : null
  })
  return { remindedAt, recentUnits: read.value.recentUnits }
}

/** The pending of one recipient: the strong not yet in a strong unit, first; then the rest that is remindable. */
export async function gateOf(input: GateInput): Promise<Gate> {
  const { store, tenant, now, recipient, destinations, box } = input
  if (box === null) return null
  const strongOf = new Map<string, readonly BoxEntry[]>()
  const first = new Map<string, BoxEntry>()
  for (const destination of destinations) {
    const read = await store.pendingStrong(tenant, destination)
    if (read.kind === 'unavailable') return null
    strongOf.set(destination.id, read.value)
    for (const entry of read.value) first.set(idOf(entry.identity), entry)
  }
  const rest = box.filter(entry => remindable(entry) && !first.has(idOf(entry.identity)))
  const known = await lastUnits(input, rest)
  if (known === null) return null
  const { strategy, kind, params } = kindFor(input)
  const pending = [
    ...[...first.values()].map(entry => pendingOf(entry, null)),
    ...rest.map((entry, at) => pendingOf(entry, known.remindedAt[at] ?? null)),
  ].map(entry => ({ ...entry, batch: kind.batchOf(params, entry) }))
  if (pending.length === 0) return null
  const batches = kind.batches(params) ?? []
  const due: Due[] = pending.map(entry => ({
    id: entry.id,
    deadline: deadlineOf(entry, strategy, batches) ?? FAR,
  }))
  const situation =
    recipient.kind === 'agent'
      ? ({ kind: 'agent', running: 'unknown' } as const)
      : ({ kind: 'person', focus: false } as const)
  const recentUnits = known.recentUnits
  const view = { now, pending, situation, lastUnitAt: null, params, zone: 'UTC', recentUnits }
  let answer: StrategyAnswer
  try {
    answer = kind.plan(view)
  } catch {
    answer = tieredKind.plan({ ...view, params: tieredDefaults(input.beatMinutes) })
  }
  const decision = hostDecision({ now, due, ceiling: null, unitsInWindow: [], answer })
  const members = new Set(decision.form ?? [])
  const byId = new Map([...first.values(), ...rest].map(entry => [idOf(entry.identity), entry]))
  const strongFor = (destination: Destination) =>
    (strongOf.get(destination.id) ?? []).filter(entry => members.has(idOf(entry.identity)))
  const defaultBatch = batches[0]?.name ?? null
  function beats(destination: Destination): readonly Batched[] {
    if (destination.minLevel !== 'weak') return []
    const own = new Set(strongFor(destination).map(entry => idOf(entry.identity)))
    const grouped = new Map<string, SendIdentity[]>()
    for (const entry of pending) {
      if (!members.has(entry.id) || own.has(entry.id)) continue
      grouped.set(entry.batch, [...(grouped.get(entry.batch) ?? []), byId.get(entry.id)!.identity])
    }
    return [...grouped].map(([batch, identities]) => ({
      key: batch === defaultBatch ? null : `${batch}@${now}`,
      members: identities,
    }))
  }
  return {
    strong: destination => strongFor(destination).map(entry => entry.identity),
    beats,
    lookAt: decision.lookAt,
  }
}
