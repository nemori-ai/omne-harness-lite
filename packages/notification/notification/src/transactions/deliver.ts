import {
  asleep,
  composeBody,
  planBeat,
  planRetry,
  planStrong,
  redact,
  snoozeDue,
  unitId,
  wakeDepth,
  type BeatSlot,
  type BoxEntry,
  type DeliveryResult,
  type DeliveryUnit,
  type Destination,
  type DestinationRef,
  type Disclosure,
  type Instant,
  type RecipientRef,
  type RetryPlan,
  type RetryPolicy,
  type SendIdentity,
  type StandingItem,
  type UnitBody,
  type UnitKind,
} from '@omne-harness/notification-contract'
import { unitOf, type NotificationTxn, type StoredUnit } from '../txn.ts'
import { ensureRecipient, type RecipientDefaults } from './destinations.ts'

export type FormStrongCommand = Readonly<{
  destination: DestinationRef
  now: Instant
  minIntervalMs: number
  listLimit: number
  disclosure: Disclosure
  defaults: RecipientDefaults
  only?: readonly SendIdentity[]
}>

export type FormBeatCommand = Readonly<{
  destination: DestinationRef
  slot: BeatSlot
  now: Instant
  listLimit: number
  standingOpen: number | null
  standingSet?: string
  defaults: RecipientDefaults
  only?: readonly SendIdentity[]
  key?: string
}>

const within = (only: readonly SendIdentity[]) => (entry: BoxEntry) =>
  only.some(
    each => each.source === entry.identity.source && each.eventId === entry.identity.eventId,
  )

/** The furthest the cursor may move: past every pending one up to the first that stays out of this unit. */
function prefixCursor(cursor: number, pending: readonly BoxEntry[], members: readonly BoxEntry[]) {
  let reached = cursor
  for (const entry of [...pending].sort((a, b) => a.sequence - b.sequence)) {
    if (!members.some(sameId(entry))) break
    reached = Math.max(reached, entry.sequence)
  }
  return reached
}

const sameId = (a: BoxEntry) => (b: BoxEntry) =>
  a.identity.source === b.identity.source && a.identity.eventId === b.identity.eventId

export function strongPendingAt(
  txn: NotificationTxn,
  destination: Destination,
  now: Instant,
): BoxEntry[] {
  const { recipient } = destination
  const beyond = txn.pendingStrong(destination, destination.strongCursor)
  const woken = txn
    .unresolved(recipient)
    .filter(entry => entry.level === 'strong' && !entry.quiet && !beyond.some(sameId(entry)))
    .filter(entry => snoozeDue(entry, now, txn.lastUnitAt(destination, entry.identity)))
  return [...beyond.filter(entry => !asleep(entry, now)), ...woken].sort(
    (a, b) => a.sequence - b.sequence,
  )
}

export type FormResult =
  | Readonly<{ kind: 'formed'; unit: DeliveryUnit }>
  | Readonly<{ kind: 'recalled'; unit: DeliveryUnit }>
  | Readonly<{ kind: 'wait'; until: Instant }>
  | Readonly<{ kind: 'nothing' }>

const destinationOf = (txn: NotificationTxn, ref: DestinationRef): Destination | null =>
  txn.destinations(ref.recipient).find(destination => destination.id === ref.id) ?? null

/** The destination a unit is formed for, with the recipient and its builtin destination recorded. */
function target(
  txn: NotificationTxn,
  command: Readonly<{ destination: DestinationRef; defaults: RecipientDefaults }>,
): Destination | null {
  ensureRecipient(txn, command.destination.recipient, command.defaults)
  return destinationOf(txn, command.destination)
}

function insert(
  txn: NotificationTxn,
  destination: Destination,
  kind: UnitKind,
  key: string | number,
  body: UnitBody,
  entries: readonly BoxEntry[],
  now: Instant,
): StoredUnit {
  const ref = { recipient: destination.recipient, id: destination.id }
  const members = entries.map(entry => entry.identity)
  const depth = wakeDepth(entries)
  const unit = { id: unitId(ref, kind, key), destination: ref, kind, members, body, formedAt: now }
  const stored: StoredUnit = {
    ...unit,
    depth,
    attempts: 0,
    state: 'pending',
    dueAt: now,
    last: null,
  }
  txn.putUnit(stored)
  txn.noteMembers(unit, members)
  return stored
}

/** Forms at most one strong unit of everything pending, and moves the cursor past its members. */
export function formStrongUnit(txn: NotificationTxn, command: FormStrongCommand): FormResult {
  const destination = target(txn, command)
  if (destination === null) return { kind: 'nothing' }
  const all = strongPendingAt(txn, destination, command.now)
  const pending = command.only === undefined ? all : all.filter(within(command.only))
  const facts = { ...destination, channelPresent: true, minIntervalMs: command.minIntervalMs }
  const plan = planStrong(command.now, facts, pending)
  if (plan.kind !== 'form') return plan
  const body = redact(
    composeBody('strong', plan.members, command.listLimit, null),
    command.disclosure,
  )
  const strongUnits = destination.strongUnits + 1
  const unit = insert(txn, destination, 'strong', strongUnits, body, plan.members, command.now)
  txn.putDestination({
    ...destination,
    lastStrongAt: command.now,
    strongCursor:
      command.only === undefined
        ? Math.max(destination.strongCursor, ...plan.members.map(entry => entry.sequence))
        : prefixCursor(destination.strongCursor, all, plan.members),
    strongUnits,
  })
  return { kind: 'formed', unit: unitOf(unit) }
}

/** Forms the unit of one slot once. Nothing remindable: nothing is written. */
export function formBeatUnit(txn: NotificationTxn, command: FormBeatCommand): FormResult {
  const destination = target(txn, command)
  if (destination === null) return { kind: 'nothing' }
  const key = command.key ?? command.slot.index
  const existing = txn.unit(unitId(command.destination, 'beat', key))
  if (existing !== null) return { kind: 'recalled', unit: unitOf(existing) }
  const { standingSet } = command
  const facts = {
    ...destination,
    channelPresent: true,
    minIntervalMs: 0,
    standingNews: standingSet === undefined || standingSet !== destination.standingTold,
  }
  const box = txn.unresolved(destination.recipient)
  const plan =
    command.only === undefined
      ? planBeat(command.slot, facts, box, command.standingOpen, entry =>
          txn.lastUnitAt(destination, entry.identity),
        )
      : chosenBeat(box.filter(within(command.only)), command.standingOpen, facts.standingNews)
  if (plan.kind !== 'form') return plan
  const body = composeBody('beat', plan.members, command.listLimit, plan.standingOpen)
  const unit = insert(txn, destination, 'beat', key, body, plan.members, command.now)
  const strongMembers = plan.members.filter(entry => entry.level === 'strong')
  const standingTold = standingSet ?? destination.standingTold
  if (strongMembers.length > 0 || standingTold !== destination.standingTold)
    txn.putDestination({
      ...destination,
      strongCursor: cursorAfterBeat(txn, destination, command, strongMembers),
      standingTold,
    })
  return { kind: 'formed', unit: unitOf(unit) }
}

function cursorAfterBeat(
  txn: NotificationTxn,
  destination: Destination,
  command: FormBeatCommand,
  strongMembers: readonly BoxEntry[],
): number {
  const { strongCursor } = destination
  if (strongMembers.length === 0) return strongCursor
  return command.only === undefined
    ? Math.max(strongCursor, ...strongMembers.map(entry => entry.sequence))
    : prefixCursor(strongCursor, strongPendingAt(txn, destination, command.now), strongMembers)
}

function chosenBeat(members: readonly BoxEntry[], standingOpen: number | null, news: boolean) {
  if (members.length === 0 && !(news && (standingOpen ?? 0) > 0))
    return { kind: 'nothing' } as const
  return { kind: 'form', members, standingOpen } as const
}

export type RemindCommand = Readonly<{
  recipient: RecipientRef
  item: StandingItem
  defaults: RecipientDefaults
  now: Instant
}>

/** Reminds one recipient of one standing item once: the record and its units in one commit. */
export function remindStanding(
  txn: NotificationTxn,
  command: RemindCommand,
): readonly DeliveryUnit[] {
  const { recipient, item, now } = command
  if (txn.reminded(recipient, item.id)) return []
  ensureRecipient(txn, recipient, command.defaults)
  txn.insertReminder(recipient, item.id, now)
  return txn
    .destinations(recipient)
    .filter(destination => destination.enabled)
    .map(destination =>
      unitOf(insert(txn, destination, 'standing', item.id, { kind: 'standing', item }, [], now)),
    )
}

export type RecordCommand = Readonly<{
  unit: string
  result: DeliveryResult
  policy: RetryPolicy
  now: Instant
}>

export type RecordResult =
  | Readonly<{ kind: 'recorded'; plan: RetryPlan }>
  | Readonly<{ kind: 'settled-before' }>
  | Readonly<{ kind: 'not-found' }>

const STATE = { settled: 'delivered', retry: 'pending', stop: 'stopped' } as const

/** Records one delivery of a unit. A unit that is settled stays settled. */
export function recordDelivery(txn: NotificationTxn, command: RecordCommand): RecordResult {
  const unit = txn.unit(command.unit)
  if (unit === null) return { kind: 'not-found' }
  if (unit.state !== 'pending') return { kind: 'settled-before' }
  const attempts = unit.attempts + 1
  const plan = planRetry(attempts, command.result, command.policy, command.now)
  const dueAt = plan.kind === 'retry' ? plan.at : unit.dueAt
  txn.putUnit({ ...unit, attempts, state: STATE[plan.kind], dueAt, last: command.result })
  const destination = destinationOf(txn, unit.destination)
  if (destination !== null && plan.kind !== 'retry') {
    const blockedSince = plan.kind === 'stop' ? (destination.blockedSince ?? command.now) : null
    txn.putDestination({ ...destination, blockedSince })
  }
  return { kind: 'recorded', plan }
}
