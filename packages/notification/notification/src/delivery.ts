import {
  beatSlot,
  planBeat,
  planStrong,
  recipientKey,
  sameRecipient,
  type Beat,
  type BeatSlot,
  type BoxEntry,
  type ChannelContribution,
  type DeliveryResult,
  type DeliveryUnit,
  type Destination,
  type Disclosure,
  type Instant,
  type RecipientRef,
  type RetryPolicy,
  type SendIdentity,
  type StandingItem,
  type TenantId,
} from '@omne-harness/notification-contract'
import { gateOf, type Batched } from './attention-gate.ts'
import type { ClockHints, Clock, NotificationAuthority, StandingItems } from './ports.ts'
import type {
  NotificationChannels,
  NotificationSources,
  NotificationStrategies,
} from './registries.ts'
import type { DeliveryState, NotificationStore, StoreAnswer } from './store.ts'
import type { FormResult } from './transactions/deliver.ts'
import { withBuiltin, type RecipientDefaults } from './transactions/destinations.ts'
import { standingFor } from './standing-for.ts'
import { unitOf } from './txn.ts'

export type DeliveryConfig = Readonly<{
  listLimit: number
  retry: RetryPolicy
  deliverTimeoutMs: number
  /** The beat of a recipient that set none, in minutes. Null: no beat. */
  defaultBeatMinutes: number | null
}>

export type DeliveryDependencies = Readonly<{
  /** The system principal deliveries are made as; each channel is handed it. */
  principal: unknown
  store: NotificationStore
  channels: NotificationChannels
  sources: NotificationSources
  authority: NotificationAuthority
  standing: StandingItems
  clock: Clock
  hints: ClockHints
  defaults: RecipientDefaults
  config: DeliveryConfig
  strategies?: NotificationStrategies
  zoneOf?: (tenant: TenantId) => Promise<string | null>
}>

export interface NotificationDelivery {
  /** Does everything that is due for one tenant now. Calls for one tenant never overlap. */
  advance(tenant: TenantId): Promise<void>
}

const UNKNOWN: DeliveryResult = { kind: 'unknown' }
const RESULT_KINDS = ['delivered', 'failed', 'unknown']

/** Asks a channel once. A throw, a timeout or an answer of no known kind is `unknown`. */
async function attempt(
  channel: ChannelContribution,
  delivery: Parameters<ChannelContribution['deliver']>[0],
  timeoutMs: number,
): Promise<DeliveryResult> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<DeliveryResult>(resolve => {
    timer = setTimeout(() => resolve(UNKNOWN), timeoutMs)
  })
  const answer = async (): Promise<DeliveryResult> => {
    try {
      const result = await channel.deliver(delivery)
      return RESULT_KINDS.includes(result.kind) ? result : UNKNOWN
    } catch {
      return UNKNOWN
    }
  }
  try {
    return await Promise.race([answer(), timeout])
  } finally {
    clearTimeout(timer)
  }
}

type Reminder = Readonly<{ recipient: RecipientRef; item: StandingItem }>

type OpenItems = Readonly<{ count: number; set: string }>

type Standing = Readonly<{
  /** Items of a recipient that were open at an instant, or null when they could not be read. */
  openAt(recipient: RecipientRef, instant: Instant): OpenItems | null
  strong: readonly Reminder[]
}>

const UNREADABLE: Standing = { openAt: () => null, strong: [] }
export const minutesOf = (beat: Beat, fallback: number | null) =>
  beat.kind === 'every' ? beat.minutes : beat.kind === 'off' ? null : fallback
const startOf = (slot: number, minutes: number) =>
  new Date(slot * minutes * 60_000).toISOString() as Instant

type Pass = Readonly<{
  tenant: TenantId
  now: Instant
  recipients: readonly RecipientRef[]
  destinations: readonly Destination[]
  beatMinutes(recipient: RecipientRef): number | null
  /** The unresolved notifications of a recipient, or null when they cannot be read. Read at most once. */
  box(recipient: RecipientRef): Promise<readonly BoxEntry[] | null>
  woken: Set<string>
}>

function passOf(
  deps: DeliveryDependencies,
  tenant: TenantId,
  now: Instant,
  state: DeliveryState,
): Pass {
  const { store, config, defaults } = deps
  const boxes = new Map<string, Promise<readonly BoxEntry[] | null>>()
  const minutes = new Map(
    state.beats.map(entry => [
      recipientKey(entry.recipient),
      minutesOf(entry.beat, config.defaultBeatMinutes),
    ]),
  )
  const recipients = state.beats.map(entry => entry.recipient)
  const own = (recipient: RecipientRef) =>
    state.destinations.filter(entry => sameRecipient(entry.recipient, recipient))
  return {
    tenant,
    now,
    woken: new Set(),
    recipients,
    destinations: recipients.flatMap(recipient => withBuiltin(recipient, own(recipient), defaults)),
    beatMinutes: recipient => minutes.get(recipientKey(recipient)) ?? null,
    box(recipient) {
      const key = recipientKey(recipient)
      const cached = boxes.get(key)
      if (cached !== undefined) return cached
      const read = store
        .unresolved(tenant, recipient)
        .then(box => (box.kind === 'read' ? box.value : null))
      boxes.set(key, read)
      return read
    },
  }
}

async function readStanding(deps: DeliveryDependencies, pass: Pass): Promise<Standing> {
  const addressed = await standingFor(deps, pass.tenant, pass.recipients, pass.now)
  if (addressed === null) return UNREADABLE
  const open = new Map<string, StandingItem[]>()
  const strongItems: Reminder[] = []
  for (const { item, selected } of addressed) {
    for (const { recipient, level } of selected) {
      const key = recipientKey(recipient)
      open.set(key, [...(open.get(key) ?? []), item])
      if (level === 'strong') strongItems.push({ recipient, item })
    }
  }
  const openAt = (recipient: RecipientRef, instant: Instant) => {
    const items = (open.get(recipientKey(recipient)) ?? []).filter(item => item.since <= instant)
    const set = JSON.stringify(items.map(item => [item.id, item.since, item.title]).toSorted())
    return { count: items.length, set }
  }
  return { openAt, strong: strongItems }
}

type Place = Readonly<{ destination: Destination; channel: ChannelContribution }>

function openOf(
  channels: NotificationChannels,
  pass: Pass,
  recipient: RecipientRef,
): readonly Place[] {
  return pass.destinations
    .filter(destination => sameRecipient(destination.recipient, recipient))
    .flatMap(destination => {
      const channel = channels.lookup(destination.channel, pass.tenant)
      return destination.enabled && channel.kind === 'registered'
        ? [{ destination, channel: channel.channel }]
        : []
    })
}

const among = (only: readonly SendIdentity[]) => (entry: BoxEntry) =>
  only.some(
    each => each.source === entry.identity.source && each.eventId === entry.identity.eventId,
  )

async function disclosureFor(
  deps: DeliveryDependencies,
  pass: Pass,
  destination: Destination,
  channel: ChannelContribution,
): Promise<Disclosure | 'unavailable'> {
  if (!channel.leavesSystem) return { kind: 'full' }
  try {
    return await deps.authority.disclosure(pass.tenant, destination)
  } catch {
    return 'unavailable'
  }
}

async function gateFor(
  deps: DeliveryDependencies,
  pass: Pass,
  recipient: RecipientRef,
  open: readonly Readonly<{ destination: Destination }>[],
) {
  const { store, strategies, channels, zoneOf } = deps
  return gateOf({
    store,
    strategies,
    channels,
    zoneOf,
    tenant: pass.tenant,
    now: pass.now,
    recipient,
    box: await pass.box(recipient),
    beatMinutes: pass.beatMinutes(recipient),
    destinations: open.map(each => each.destination),
  })
}

const standingIn = (channel: ChannelContribution, open: OpenItems | null) => ({
  standingOpen: open?.count ?? null,
  ...(channel.drawsStanding && open !== null ? { standingSet: open.set } : {}),
})

function batchCommand(
  pass: Pass,
  { destination, channel }: Place,
  standing: Standing,
  batch: Batched,
) {
  const minutes = pass.beatMinutes(destination.recipient)
  const slot = minutes === null ? { index: 0, start: pass.now } : beatSlot(pass.now, minutes)
  const nextSlot = batch.key === null && minutes !== null ? startOf(slot.index + 1, minutes) : null
  const key = batch.key ?? (minutes === null ? `beat@${pass.now}` : undefined)
  const open = batch.key === null ? standing.openAt(destination.recipient, slot.start) : null
  const command = {
    destination,
    slot,
    now: pass.now,
    ...standingIn(channel, open),
    only: batch.members,
    ...(key === undefined ? {} : { key }),
  }
  return { command, nextSlot }
}

const earliest = (a: Instant | null, b: Instant | null) =>
  a === null ? b : b === null || a <= b ? a : b

const wakeOf = (box: readonly BoxEntry[] | null, now: Instant) =>
  (box ?? [])
    .map(entry => entry.marks.snoozedUntil)
    .filter((at): at is Instant => at !== null && at > now)
    .reduce<Instant | null>(earliest, null)

function beatDue(
  { destination, channel }: Place,
  slot: BeatSlot,
  box: readonly BoxEntry[],
  open: OpenItems | null,
  told: string | undefined,
): boolean {
  const facts = {
    ...destination,
    channelPresent: true,
    minIntervalMs: 0,
    standingNews: !channel.drawsStanding || open?.set !== told,
  }
  return planBeat(slot, facts, box, open?.count ?? null).kind === 'form'
}

export function createDelivery(deps: DeliveryDependencies): NotificationDelivery {
  const { store, channels, config, defaults } = deps
  const fixed = { listLimit: config.listLimit, defaults }

  const wake = (pass: Pass, at: Instant) => {
    pass.woken.add(at)
    deps.hints.wakeAt(pass.tenant, at)
  }

  const destinationOf = (pass: Pass, ref: DeliveryUnit['destination']) =>
    pass.destinations.find(
      entry => entry.id === ref.id && sameRecipient(entry.recipient, ref.recipient),
    ) ?? null

  async function deliver(pass: Pass, unit: DeliveryUnit): Promise<void> {
    const destination = destinationOf(pass, unit.destination)
    const record = (result: DeliveryResult) => {
      const command = { unit: unit.id, result, policy: config.retry, now: deps.clock.now() }
      return store.recordDelivery(pass.tenant, command)
    }
    if (destination === null) {
      await record({ kind: 'failed', reason: 'destination-removed', retryable: false })
      return
    }
    const channel = channels.lookup(destination.channel, pass.tenant)
    if (!destination.enabled || channel.kind !== 'registered') return
    const { recipient, address } = destination
    const delivery = { principal: deps.principal, tenant: pass.tenant, recipient, address, unit }
    const answer = await record(await attempt(channel.channel, delivery, config.deliverTimeoutMs))
    if (answer.kind !== 'committed' || answer.value.kind !== 'recorded') return
    const { plan } = answer.value
    if (plan.kind === 'retry') wake(pass, plan.at)
  }

  async function formed(pass: Pass, answer: StoreAnswer<FormResult>): Promise<void> {
    if (answer.kind !== 'committed') return
    if (answer.value.kind === 'wait') wake(pass, answer.value.until)
    if (answer.value.kind === 'formed') await deliver(pass, answer.value.unit)
  }

  async function strong(
    pass: Pass,
    destination: Destination,
    channel: ChannelContribution,
    only?: readonly SendIdentity[],
  ) {
    const pending = await store.pendingStrong(pass.tenant, destination, pass.now)
    if (pending.kind === 'unavailable') return
    const minIntervalMs = channel.defaultMinIntervalMs
    const facts = { ...destination, channelPresent: true, minIntervalMs }
    const chosen = only === undefined ? pending.value : pending.value.filter(among(only))
    const plan = planStrong(pass.now, facts, chosen)
    if (plan.kind === 'wait') wake(pass, plan.until)
    if (plan.kind !== 'form') return
    const disclosure = await disclosureFor(deps, pass, destination, channel)
    if (disclosure === 'unavailable') return
    const { now } = pass
    const chosenOnly = only === undefined ? {} : { only }
    const command = { destination, now, minIntervalMs, disclosure, ...fixed, ...chosenOnly }
    await formed(pass, await store.formStrong(pass.tenant, command))
  }

  async function batched(pass: Pass, place: Place, standing: Standing, batch: Batched) {
    const { command, nextSlot } = batchCommand(pass, place, standing, batch)
    if (nextSlot !== null) wake(pass, nextSlot)
    await formed(pass, await store.formBeat(pass.tenant, { ...command, ...fixed }))
  }

  async function beat(pass: Pass, place: Place, standing: Standing) {
    const { destination, channel } = place
    const { recipient } = destination
    const minutes = pass.beatMinutes(recipient)
    if (minutes === null || destination.minLevel !== 'weak') return
    const box = await pass.box(recipient)
    if (box === null) return
    const slot = beatSlot(pass.now, minutes)
    const open = standing.openAt(recipient, slot.start)
    let told = destination.standingTold
    if (beatDue(place, slot, box, open, told)) {
      const command = { destination, slot, now: pass.now, ...standingIn(channel, open), ...fixed }
      const answer = await store.formBeat(pass.tenant, command)
      if (answer.kind === 'committed' && answer.value.kind === 'formed') told = open?.set ?? told
      await formed(pass, answer)
    }
    const next = beatSlot(startOf(slot.index + 1, minutes), minutes)
    const later = standing.openAt(recipient, pass.now)
    if (beatDue(place, next, box, later, told)) wake(pass, next.start)
  }

  async function remind(pass: Pass, { recipient, item }: Reminder): Promise<void> {
    const reminded = await store.reminded(pass.tenant, recipient)
    if (reminded.kind === 'unavailable' || reminded.value.includes(item.id)) return
    const answer = await store.remind(pass.tenant, { recipient, item, defaults, now: pass.now })
    if (answer.kind !== 'committed') return
    for (const unit of answer.value) await deliver(pass, unit)
  }

  async function run(tenant: TenantId): Promise<void> {
    const now = deps.clock.now()
    const read = await store.delivery(tenant, now)
    if (read.kind === 'unavailable') return
    const pass = passOf(deps, tenant, now, read.value)
    for (const due of read.value.due) await deliver(pass, unitOf(due))
    const standing = await readStanding(deps, pass)
    for (const recipient of pass.recipients) {
      const open = openOf(channels, pass, recipient)
      const gate = await gateFor(deps, pass, recipient, open)
      for (const place of open) {
        const { destination, channel } = place
        if (gate === null) {
          await strong(pass, destination, channel)
          await beat(pass, place, standing)
          continue
        }
        const only = gate.strong(destination)
        if (only.length > 0) await strong(pass, destination, channel, only)
        for (const batch of gate.beats(destination))
          if (batch.members.length > 0) await batched(pass, place, standing, batch)
      }
      const lookAt = earliest(gate?.lookAt ?? null, wakeOf(await pass.box(recipient), pass.now))
      if (lookAt !== null && !pass.woken.has(lookAt)) wake(pass, lookAt)
    }
    for (const reminder of standing.strong) await remind(pass, reminder)
  }

  const running = new Map<TenantId, { again: boolean; done: Promise<void> }>()
  return {
    advance(tenant) {
      const current = running.get(tenant)
      if (current !== undefined) {
        current.again = true
        return current.done
      }
      const turn = { again: false, done: Promise.resolve() }
      turn.done = (async () => {
        try {
          do {
            turn.again = false
            await run(tenant)
          } while (turn.again)
        } finally {
          running.delete(tenant)
        }
      })()
      running.set(tenant, turn)
      return turn.done
    },
  }
}
