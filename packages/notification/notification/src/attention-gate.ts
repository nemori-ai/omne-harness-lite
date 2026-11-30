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
  type StrategyAnswer,
  type StrategyKind,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { StrategyOf } from './ports.ts'
import type { NotificationStrategies } from './registries.ts'
import type { NotificationStore } from './store.ts'

/** Which of today's two plannings the host lets run for one recipient; null lets both run as without a strategy. */
export type Gate = Readonly<{
  strong(destination: Destination): boolean
  beat: boolean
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

function pendingOf(
  entry: BoxEntry,
  remindedAt: Instant | null,
): Omit<PendingNotification, 'batch'> {
  return {
    id: entry.identity.eventId,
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

/** The pending of one recipient: the strong not yet in a strong unit, first; then the rest that is remindable. */
export async function gateOf(input: GateInput): Promise<Gate> {
  const { store, tenant, now, recipient, destinations, box } = input
  if (box === null) return null
  const strongOf = new Map<string, Set<string>>()
  const first = new Map<string, BoxEntry>()
  for (const destination of destinations) {
    const read = await store.pendingStrong(tenant, destination)
    if (read.kind === 'unavailable') return null
    strongOf.set(destination.id, new Set(read.value.map(entry => entry.identity.eventId)))
    for (const entry of read.value) first.set(entry.identity.eventId, entry)
  }
  // Not the first time: one instant before arrival, so a beat takes what arrived at its start.
  const rest = box.filter(entry => remindable(entry) && !first.has(entry.identity.eventId))
  const { strategy, kind, params } = kindFor(input)
  const pending = [
    ...[...first.values()].map(entry => pendingOf(entry, null)),
    ...rest.map(entry => pendingOf(entry, earlier(entry.acceptedAt))),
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
  const view = { now, pending, situation, lastUnitAt: null, params, zone: 'UTC', recentUnits: [] }
  let answer: StrategyAnswer
  try {
    answer = kind.plan(view)
  } catch {
    answer = tieredKind.plan({ ...view, params: tieredDefaults(input.beatMinutes) })
  }
  const decision = hostDecision({ now, due, ceiling: null, unitsInWindow: [], answer })
  const members = new Set(decision.form ?? [])
  return {
    strong: destination => [...(strongOf.get(destination.id) ?? [])].some(id => members.has(id)),
    beat: [...members].some(id => !first.has(id)),
    lookAt: decision.lookAt,
  }
}
