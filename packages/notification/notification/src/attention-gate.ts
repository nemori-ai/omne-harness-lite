import {
  arrivedAt,
  asleep,
  deadlineOf,
  effectiveStrategy,
  hostDecision,
  remindable,
  snoozeDue,
  tieredKind,
  instantSchema,
  type Batch,
  type BoxEntry,
  type Destination,
  type Due,
  type Instant,
  type PendingNotification,
  type RecipientSituation,
  type RecipientRef,
  type SendIdentity,
  type StrategyAnswer,
  type HostedStrategyKind,
  type StrategyFailure,
  type StrategyView,
  type StrategyRecord,
  type TenantId,
  type WakeCeiling,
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

const FAR = new Date(Date.UTC(9999, 0, 1)).toISOString() as Instant
const earlier = (instant: Instant): Instant =>
  new Date(Date.parse(instant) - 1).toISOString() as Instant

type Asked =
  | Readonly<{
      kind: 'asked'
      batches: readonly Batch[]
      pending: Pending[]
      answer: StrategyAnswer
    }>
  | Readonly<{ kind: 'failed'; reason: string }>
type ViewFor = (
  pending: readonly Pending[],
  zoned: boolean,
) => Promise<Omit<StrategyView, 'params'>>

const failed = (reason: string) => ({ kind: 'failed', reason }) as const
const shapeOf = (batch: unknown) =>
  typeof batch === 'object' &&
  batch !== null &&
  typeof (batch as Batch).name === 'string' &&
  Number.isInteger((batch as Batch).boundMs) &&
  (batch as Batch).boundMs > 0
const instantOrNull = (value: unknown) => value === null || instantSchema.safeParse(value).success

function batchesFrom(answer: unknown): readonly Batch[] | null {
  return Array.isArray(answer) && answer.length > 0 && answer.every(shapeOf)
    ? (answer as Batch[])
    : null
}

function answerProblem(answer: unknown): string | null {
  const { remind, askAgainAt } = (answer ?? {}) as Partial<StrategyAnswer>
  if (!Array.isArray(remind) || !remind.every(id => typeof id === 'string'))
    return 'plan answered a remind that is not a list of strings'
  return instantOrNull(askAgainAt) ? null : 'plan answered an askAgainAt that is not an instant'
}

class Misfit extends Error {}

async function batched(
  kind: HostedStrategyKind,
  params: unknown,
  entries: readonly Omit<Pending, 'batch'>[],
  batches: readonly Batch[],
): Promise<Pending[]> {
  const names = new Set(batches.map(batch => batch.name))
  const pending: Pending[] = []
  for (const entry of entries) {
    const batch: unknown = await kind.batchOf(params, entry)
    if (typeof batch !== 'string' || !names.has(batch))
      throw new Misfit(`batchOf answered a batch that batches does not name: ${String(batch)}`)
    pending.push({ ...entry, batch })
  }
  return pending
}

async function askKind(
  kind: HostedStrategyKind,
  params: unknown,
  entries: readonly Omit<Pending, 'batch'>[],
  viewFor: ViewFor,
): Promise<Asked> {
  try {
    const batches = batchesFrom(await kind.batches(params))
    if (batches === null) return failed('batches did not answer a non-empty list of batches')
    const pending = await batched(kind, params, entries, batches)
    const zoned: unknown = (await kind.usesZone?.(params)) ?? true
    if (typeof zoned !== 'boolean') return failed('usesZone did not answer a boolean')
    const answer: unknown = await kind.plan({ ...(await viewFor(pending, zoned)), params })
    const problem = answerProblem(answer)
    return problem === null
      ? { kind: 'asked', batches, pending, answer: answer as StrategyAnswer }
      : failed(problem)
  } catch (error) {
    return failed(error instanceof Error ? error.message : String(error))
  }
}

async function chosenOrDefault(
  input: GateInput,
  record: StrategyRecord | null,
  ceiling: WakeCeiling | null,
  entries: readonly Omit<Pending, 'batch'>[],
  viewFor: ViewFor,
): Promise<Readonly<{ asked: Asked; failure: string | null }>> {
  const strategy = effectiveStrategy(record, input.beatMinutes, ceiling)
  const found = input.strategies?.lookup(strategy.kind, input.tenant)
  const asked =
    found?.kind === 'registered'
      ? await askKind(found.strategy, strategy.params, entries, viewFor)
      : failed('the kind is not on the point now')
  if (asked.kind === 'asked') return { asked, failure: null }
  const defaults = effectiveStrategy(null, input.beatMinutes, ceiling).params
  const fallback = await askKind(tieredKind, defaults, entries, viewFor)
  return { asked: fallback, failure: record?.chosen == null ? null : asked.reason }
}

async function noteFailure(
  input: GateInput,
  record: StrategyRecord | null,
  known: StrategyFailure | null,
  reason: string | null,
): Promise<void> {
  const kind = record?.chosen?.kind
  if (kind === undefined) return
  const next = reason === null ? null : { kind, reason, at: input.now }
  const same =
    next === null ? known === null : known?.kind === next.kind && known.reason === next.reason
  if (same) return
  try {
    await input.store.noteStrategyFailure(input.tenant, {
      recipient: input.recipient,
      failure: next,
    })
  } catch {
    return
  }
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
  now: Instant,
  lastUnitAt: Instant | null,
): Omit<PendingNotification, 'batch'> {
  const woken = snoozeDue(entry, now, lastUnitAt)
  return {
    id: idOf(entry.identity),
    level: entry.level,
    source: entry.source,
    type: entry.type,
    attributes: {},
    subscribed: entry.cause.kind === 'subscription' ? entry.cause.scope : null,
    acceptedAt: woken ? arrivedAt(entry) : entry.acceptedAt,
    replaceKey: entry.replaceKey,
    named: entry.cause.kind === 'named',
    remindedAt: woken ? null : remindedAt,
  }
}

export type Batched = Readonly<{ key: string | null; members: readonly SendIdentity[] }>
const RECENT = 64

/** When each was last in a unit; one of the rest older than every cursor and not in the index was, just before it arrived. Under a ceiling a pending strong one may have been carried in a batch. */
async function lastUnits(input: GateInput, first: readonly BoxEntry[], rest: readonly BoxEntry[]) {
  const identities = [...first, ...rest].map(entry => entry.identity)
  const read = await input.store.attention(input.tenant, input.recipient, identities, RECENT)
  if (read.kind === 'unavailable') return null
  const ceiling = input.recipient.kind === 'agent' ? read.value.ceiling : null
  const unitAt = (at: number) => read.value.lastUnitAt[at] ?? null
  const firstAt = first.map((_, at) => (ceiling === null ? null : unitAt(at)))
  const floor = Math.min(...input.destinations.map(destination => destination.strongCursor))
  const remindedAt = rest.map((entry, at) => {
    const known = unitAt(first.length + at)
    if (known !== null) return known
    // A strong one that is not pending strong was quiet or in a strong unit: never a first time.
    const old = entry.level === 'strong' || entry.sequence <= floor
    return old ? earlier(entry.acceptedAt) : null
  })
  const { recentUnits, strategy, focus, failure } = read.value
  const lastAt = (at: number) => unitAt(at)
  return { firstAt, remindedAt, lastAt, recentUnits, strategy, focus, ceiling, failure }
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
    const read = await input.store.pendingStrong(input.tenant, destination, input.now)
    if (read.kind === 'unavailable') return null
    strongOf.set(destination.id, read.value)
    for (const entry of read.value) first.set(idOf(entry.identity), entry)
  }
  const open = box.filter(
    entry => !asleep(entry, input.now) && remindable(entry, { now: input.now, lastUnitAt: null }),
  )
  const candidates = open.filter(entry => !first.has(idOf(entry.identity)))
  const read = await lastUnits(input, [...first.values()], candidates)
  if (read === null) return null
  const at = (index: number) => first.size + index
  const kept = candidates.flatMap((entry, index) =>
    remindable(entry, { now: input.now, lastUnitAt: read.lastAt(at(index)) }) ? [index] : [],
  )
  const known = {
    ...read,
    remindedAt: kept.map(index => read.remindedAt[index] ?? null),
    lastAt: (index: number) =>
      index < first.size ? read.lastAt(index) : read.lastAt(at(kept[index - first.size]!)),
  }
  const rest = kept.map(index => candidates[index]!)
  return { strongOf, first: [...first.values()], rest, known }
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

/** The members the host forms now, destination by destination: the strong of a destination in its strong unit, the rest by batch. Under a ceiling a destination forms one unit: its strong unit when that is all, else one batch of everything. */
function unitsOf(
  facts: Facts,
  pending: readonly Pending[],
  members: ReadonlySet<string>,
  defaultBatch: string | null,
  now: Instant,
): Pick<NonNullable<Gate>, 'strong' | 'beats'> {
  const ceiled = facts.known.ceiling !== null
  const byId = new Map([...facts.first, ...facts.rest].map(entry => [idOf(entry.identity), entry]))
  const strongFor = (destination: Destination) =>
    (facts.strongOf.get(destination.id) ?? []).filter(entry => members.has(idOf(entry.identity)))
  function grouped(destination: Destination) {
    const own = new Set(strongFor(destination).map(entry => idOf(entry.identity)))
    const groups = new Map<string, SendIdentity[]>()
    for (const entry of pending) {
      if (!members.has(entry.id) || own.has(entry.id)) continue
      groups.set(entry.batch, [...(groups.get(entry.batch) ?? []), byId.get(entry.id)!.identity])
    }
    return groups
  }
  const merged = (destination: Destination) => {
    if (!ceiled || destination.minLevel !== 'weak') return false
    const groups = grouped(destination).size
    return groups > 1 || (groups === 1 && strongFor(destination).length > 0)
  }
  function beats(destination: Destination): readonly Batched[] {
    if (destination.minLevel !== 'weak') return []
    if (merged(destination)) {
      const own = strongFor(destination).map(entry => entry.identity)
      return [
        { key: `wake@${now}`, members: [...own, ...[...grouped(destination).values()].flat()] },
      ]
    }
    return [...grouped(destination)].map(([batch, identities]) => ({
      key: batch === defaultBatch ? null : `${batch}@${now}`,
      members: identities,
    }))
  }
  const strong = (destination: Destination) =>
    merged(destination) ? [] : strongFor(destination).map(entry => entry.identity)
  return { strong, beats }
}

function inWindow(recent: readonly Instant[], now: Instant, ceiling: WakeCeiling | null) {
  if (ceiling === null) return []
  const from = Date.parse(now) - ceiling.windowMs
  return [...new Set(recent)].filter(at => Date.parse(at) > from && at <= now)
}

export async function gateOf(input: GateInput): Promise<Gate> {
  const facts = input.box === null ? null : await factsOf(input, input.box)
  if (facts === null) return null
  const { ceiling, recentUnits } = facts.known
  const entries = [
    ...facts.first.map((entry, at) =>
      pendingOf(entry, facts.known.firstAt[at] ?? null, input.now, facts.known.lastAt(at)),
    ),
    ...facts.rest.map((entry, at) =>
      pendingOf(
        entry,
        facts.known.remindedAt[at] ?? null,
        input.now,
        facts.known.lastAt(facts.first.length + at),
      ),
    ),
  ]
  if (entries.length === 0) return null
  const record = facts.known.strategy
  const viewFor: ViewFor = (pending, zoned) => viewOf(input, facts, pending, zoned)
  const { asked, failure } = await chosenOrDefault(input, record, ceiling, entries, viewFor)
  await noteFailure(input, record, facts.known.failure, failure)
  if (asked.kind === 'failed') return null
  const { batches, pending, answer } = asked
  const since = record?.since ?? effectiveStrategy(null, input.beatMinutes).since
  const due: Due[] = pending.map(entry => ({
    id: entry.id,
    deadline: deadlineOf(entry, { since }, batches) ?? FAR,
  }))
  const { now } = input
  const unitsInWindow = inWindow(recentUnits, now, ceiling)
  const decision = hostDecision({ now, due, ceiling, unitsInWindow, answer })
  const formed = unitsOf(
    facts,
    pending,
    new Set(decision.form ?? []),
    batches[0]?.name ?? null,
    now,
  )
  return { ...formed, lookAt: decision.lookAt }
}
