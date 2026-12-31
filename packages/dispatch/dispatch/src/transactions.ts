import {
  deliveryPlaced,
  copiesDropped,
  dispatchLoopKey,
  dispatchesInnerSteps,
  namingRefusal,
  stopConfirmed,
  transition,
  type AskedIsolation,
  type Delivery,
  type Dispatch,
  type DispatchEvent,
  type DispatchId,
  type Instant,
  type InterruptedNodes,
  type Landing,
  type Notice,
  type SessionRef,
  type TransitionRefusal,
} from '@omne-harness/dispatch-contract'
import type { DispatchTxn } from './txn.ts'

export type AcceptCommand = Readonly<{
  dispatch: Dispatch
  asked: AskedIsolation
  maxOpen: number
}>

export type AcceptResult =
  | Readonly<{ kind: 'accepted'; dispatch: Dispatch }>
  | Readonly<{ kind: 'recalled'; dispatch: Dispatch }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'refused'; reason: 'too-many-open' | 'name-taken' | 'isolation-unsaid' }>

const FIXED = ['dispatcher', 'call', 'mode', 'agent', 'name', 'instruction', 'expectation'] as const

/** What a request fixes, and of its loop the name or the graph. A second request under the same identity must fix the same. */
const sameRequest = (known: Dispatch, asked: Dispatch): boolean =>
  FIXED.every(member => known[member] === asked[member]) &&
  (known.isolation === null) === (asked.isolation === null) &&
  dispatchLoopKey(known.loop) === dispatchLoopKey(asked.loop) &&
  JSON.stringify(known.shape) === JSON.stringify(asked.shape)

/** One transaction: the dispatch is registered once; what is open beside it, and whether it is an inner step, is judged with it. */
export function acceptDispatch(txn: DispatchTxn, command: AcceptCommand): AcceptResult {
  const { dispatch } = command
  const known = txn.dispatch(dispatch.id)
  if (known !== null)
    return sameRequest(known, dispatch)
      ? { kind: 'recalled', dispatch: known }
      : { kind: 'conflict' }
  const open = txn.openOf(dispatch.dispatcher)
  if (open.length >= command.maxOpen) return { kind: 'refused', reason: 'too-many-open' }
  const reason = namingRefusal(dispatch, command.asked, open)
  if (reason !== null) return { kind: 'refused', reason }
  const isInnerStep = dispatchesInnerSteps(txn.ofSession(dispatch.dispatcher))
  const registered = Object.freeze({ ...dispatch, isInnerStep })
  txn.insert(registered)
  return { kind: 'accepted', dispatch: registered }
}

export type EventCommand = Readonly<{
  of: Readonly<{ id: DispatchId }> | Readonly<{ session: SessionRef }>
  event: DispatchEvent
  at: Instant
}>

export type EventResult =
  | Readonly<{ kind: 'changed' | 'recalled' | 'unchanged'; dispatch: Dispatch }>
  | Readonly<{ kind: 'refused'; reason: TransitionRefusal; detail?: string; dispatch: Dispatch }>
  | Readonly<{ kind: 'absent' }>

/** One transaction: the row is read, the cell of the table is applied, the row is written. */
export function applyEvent(txn: DispatchTxn, command: EventCommand): EventResult {
  const found = 'id' in command.of ? txn.dispatch(command.of.id) : txn.ofSession(command.of.session)
  if (found === null) return { kind: 'absent' }
  const result = transition(found, command.event, command.at)
  if (result.kind === 'refused') return { ...result, dispatch: found }
  if (result.kind !== 'changed') return { kind: result.kind, dispatch: found }
  txn.replace(result.next)
  return { kind: 'changed', dispatch: result.next }
}

export type DeliveryCommand = Readonly<{
  id: DispatchId
  handed: Dispatch['state']
  delivery: Exclude<Delivery, { kind: 'pending' }>
  at: Instant
}>

export type DeliveryResult =
  | Readonly<{ kind: 'recorded' | 'recalled'; dispatch: Dispatch }>
  | Readonly<{ kind: 'conflict'; dispatch: Dispatch }>
  | Readonly<{ kind: 'absent' }>

const placeOf = (delivery: Delivery | null): string | null =>
  delivery === null ? null : delivery.kind === 'delivered' ? delivery.to : delivery.kind

/** One transaction: a pending delivery gets its one place. A place already recorded is never replaced. */
export function recordDelivery(txn: DispatchTxn, command: DeliveryCommand): DeliveryResult {
  const found = txn.dispatch(command.id)
  if (found === null) return { kind: 'absent' }
  if (found.delivery?.kind !== 'pending')
    return placeOf(found.delivery) === placeOf(command.delivery)
      ? { kind: 'recalled', dispatch: found }
      : { kind: 'conflict', dispatch: found }
  const placed = deliveryPlaced(found, command.handed, command.delivery)
  if (placed === null) return { kind: 'conflict', dispatch: found }
  const next = Object.freeze({ ...placed, changedAt: command.at })
  txn.replace(next)
  return { kind: 'recorded', dispatch: next }
}

export type NoticeCommand = Readonly<{
  id: DispatchId
  notice: Exclude<Notice, 'pending'>
  at: Instant
}>

export type NoticeResult = DeliveryResult

/** One transaction: an event still owed gets its one end. An end already recorded is never replaced. */
export function recordNotice(txn: DispatchTxn, command: NoticeCommand): NoticeResult {
  const found = txn.dispatch(command.id)
  if (found === null) return { kind: 'absent' }
  if (found.notice !== 'pending')
    return found.notice === command.notice
      ? { kind: 'recalled', dispatch: found }
      : { kind: 'conflict', dispatch: found }
  const next = Object.freeze({ ...found, notice: command.notice, changedAt: command.at })
  txn.replace(next)
  return { kind: 'recorded', dispatch: next }
}

export type StopCommand = Readonly<{
  id: DispatchId
  at: Instant
  nodes: InterruptedNodes
  landing: Landing | null
}>

/** One transaction: the stop that was asked for is recorded as confirmed, once. */
export function confirmStop(txn: DispatchTxn, command: StopCommand): Dispatch | null {
  const found = txn.dispatch(command.id)
  const next =
    found === null ? null : stopConfirmed(found, command.nodes, command.at, command.landing)
  if (next === null) return found
  txn.replace(next)
  return next
}

export type DropCommand = Readonly<{ id: DispatchId; at: Instant }>

export function dropCopies(txn: DispatchTxn, { id, at }: DropCommand): Dispatch | null {
  const found = txn.dispatch(id)
  const next = found === null ? null : copiesDropped(found, at)
  if (next === null) return found
  txn.replace(next)
  return next
}
