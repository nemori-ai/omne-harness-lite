import {
  deadlineOf,
  effectiveStrategy,
  hostDecision,
  remindable,
  tieredDefaults,
  tieredKind,
  type AttentionStrategy,
  type BoxEntry,
  type Destination,
  type Due,
  type Instant,
  type PendingNotification,
  type RecipientSituation,
  type RecipientRef,
  type SendIdentity,
  type StrategyAnswer,
  type StrategyKind,
  type StrategyRecord,
  type TenantId,
} from '@omne-harness/notification-contract'
import type { NotificationChannels, NotificationStrategies } from './registries.ts'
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
  channels: NotificationChannels
  zoneOf: ((tenant: TenantId) => Promise<string | null>) | undefined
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

function kindFor(
  input: GateInput,
  record: StrategyRecord | null,
): Readonly<{
  strategy: AttentionStrategy
  kind: StrategyKind
  params: unknown
}> {
  const defaults = tieredDefaults(input.beatMinutes)
  const strategy = effectiveStrategy(record, input.beatMinutes)
  const found = input.strategies?.lookup(strategy.kind, input.tenant)
  return found?.kind === 'registered'
    ? { strategy, kind: found.strategy, params: strategy.params }
    : { strategy: { ...strategy, since: ZERO }, kind: tieredKind, params: defaults }
}

async function zoneFor(input: GateInput, used: boolean): Promise<string | null> {
  if (!used) return null
  if (input.zoneOf === undefined) return 'UTC'
  try {
    return await input.zoneOf(input.tenant)
  } catch {
    return null
  }
}

/** Busy if one place says so; free if none does and one says free; else unknown. A throw is unknown. */
async function running(input: GateInput): Promise<boolean | 'unknown'> {
  const answers = await Promise.all(
    input.destinations.map(async destination => {
      const found = input.channels.lookup(destination.channel, input.tenant)
      if (!destination.enabled || found.kind !== 'registered') return 'unknown'
      const { busy } = found.channel
      if (busy === undefined) return 'unknown'
      const { recipient, address } = destination
      try {
        return await busy({ tenant: input.tenant, recipient, address })
      } catch {
        return 'unknown'
      }
    }),
  )
  if (answers.includes(true)) return true
  return answers.includes(false) ? false : 'unknown'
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
    subscribed: entry.cause.kind === 'subscription' ? entry.cause.scope : null,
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
  const { recentUnits, strategy, focus } = read.value
  return { remindedAt, recentUnits, strategy, focus }
}

type Known = NonNullable<Awaited<ReturnType<typeof lastUnits>>>
type Facts = Readonly<{
  strongOf: ReadonlyMap<string, readonly BoxEntry[]>
  first: readonly BoxEntry[]
  rest: readonly BoxEntry[]
  known: Known
}>
type Pending = PendingNotification

/** What one recipient has pending: the strong not yet in a strong unit, first; then the rest that is remindable. Null: it cannot be read now. */
async function factsOf(input: GateInput, box: readonly BoxEntry[]): Promise<Facts | null> {
  const strongOf = new Map<string, readonly BoxEntry[]>()
  const first = new Map<string, BoxEntry>()
  for (const destination of input.destinations) {
    const read = await input.store.pendingStrong(input.tenant, destination)
    if (read.kind === 'unavailable') return null
    strongOf.set(destination.id, read.value)
    for (const entry of read.value) first.set(idOf(entry.identity), entry)
  }
  const rest = box.filter(entry => remindable(entry) && !first.has(idOf(entry.identity)))
  const known = await lastUnits(input, rest)
  return known === null ? null : { strongOf, first: [...first.values()], rest, known }
}

async function viewOf(input: GateInput, facts: Facts, pending: readonly Pending[], zoned: boolean) {
  const { recentUnits, focus } = facts.known
  const situation: RecipientSituation =
    input.recipient.kind === 'agent'
      ? { kind: 'agent', running: await running(input) }
      : { kind: 'person', focus }
  const lastUnitAt = recentUnits.reduce<Instant | null>(
    (a, b) => (a === null || b > a ? b : a),
    null,
  )
  const zone = await zoneFor(input, zoned)
  return { now: input.now, pending, situation, lastUnitAt, zone, recentUnits }
}

/** The members the host forms now, destination by destination: the strong of a destination in its strong unit, the rest by batch. */
function unitsOf(
  facts: Facts,
  pending: readonly Pending[],
  members: ReadonlySet<string>,
  defaultBatch: string | null,
  now: Instant,
): Pick<NonNullable<Gate>, 'strong' | 'beats'> {
  const byId = new Map([...facts.first, ...facts.rest].map(entry => [idOf(entry.identity), entry]))
  const strongFor = (destination: Destination) =>
    (facts.strongOf.get(destination.id) ?? []).filter(entry => members.has(idOf(entry.identity)))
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
  return { strong: destination => strongFor(destination).map(entry => entry.identity), beats }
}

export async function gateOf(input: GateInput): Promise<Gate> {
  const facts = input.box === null ? null : await factsOf(input, input.box)
  if (facts === null) return null
  const { strategy, kind, params } = kindFor(input, facts.known.strategy)
  const pending: Pending[] = [
    ...facts.first.map(entry => pendingOf(entry, null)),
    ...facts.rest.map((entry, at) => pendingOf(entry, facts.known.remindedAt[at] ?? null)),
  ].map(entry => ({ ...entry, batch: kind.batchOf(params, entry) }))
  if (pending.length === 0) return null
  const batches = kind.batches(params) ?? []
  const due: Due[] = pending.map(entry => ({
    id: entry.id,
    deadline: deadlineOf(entry, strategy, batches) ?? FAR,
  }))
  const view = await viewOf(input, facts, pending, kind.usesZone?.(params) ?? true)
  let answer: StrategyAnswer
  try {
    answer = kind.plan({ ...view, params })
  } catch {
    answer = tieredKind.plan({ ...view, params: tieredDefaults(input.beatMinutes) })
  }
  const { now } = input
  const decision = hostDecision({ now, due, ceiling: null, unitsInWindow: [], answer })
  const formed = unitsOf(
    facts,
    pending,
    new Set(decision.form ?? []),
    batches[0]?.name ?? null,
    now,
  )
  return { ...formed, lookAt: decision.lookAt }
}
