import {
  sameSubscription,
  type Beat,
  type Instant,
  type RecipientRef,
  type StrategyChoice,
  type StrategyFailure,
  type StrategyRecord,
  type Subscription,
  type SubscriptionKey,
  type WakeCeiling,
} from '@omne-harness/notification-contract'
import type { NotificationTxn } from '../txn.ts'
import { ensureRecipient, type RecipientDefaults } from './destinations.ts'
import { oweNotice } from './scopes.ts'

/** `expected` is the subscription the decision was made on. A different one now is stale. `scoped`: the source closes this scope, so a set first looks for it among the closed ones. */
export type SubscribeCommand = Readonly<{
  key: SubscriptionKey
  expected: Subscription | null
  next: Subscription | null
  defaults: RecipientDefaults
  scoped?: Readonly<{ now: Instant }>
}>

export type SubscribeResult =
  | Readonly<{ kind: 'written' }>
  | Readonly<{ kind: 'stale' }>
  | Readonly<{ kind: 'scope-closed' }>

function closedOn(txn: NotificationTxn, command: SubscribeCommand) {
  const { key, next, scoped } = command
  if (scoped === undefined || next === null || key.scope.kind !== 'subject') return null
  return txn.closedScope(key.source, key.scope.equals)
}

export function writeSubscription(
  txn: NotificationTxn,
  command: SubscribeCommand,
): SubscribeResult {
  const closed = closedOn(txn, command)
  if (closed !== null) {
    oweNotice(txn, closed, command.key.recipient, command.defaults, command.scoped!.now)
    return { kind: 'scope-closed' }
  }
  if (!sameSubscription(txn.subscription(command.key), command.expected)) return { kind: 'stale' }
  if (command.next === null) txn.deleteSubscription(command.key)
  else {
    ensureRecipient(txn, command.key.recipient, command.defaults)
    txn.putSubscription(command.next)
  }
  return { kind: 'written' }
}

export type BeatCommand = Readonly<{ recipient: RecipientRef; beat: Beat }>

export function writeBeat(txn: NotificationTxn, command: BeatCommand): void {
  txn.setBeat(command.recipient, command.beat)
}

export type FocusCommand = Readonly<{ recipient: RecipientRef; on: boolean }>

export function writeFocus(txn: NotificationTxn, command: FocusCommand): null {
  txn.putFocus(command.recipient, command.on)
  return null
}

export type CeilingCommand = Readonly<{ recipient: RecipientRef; ceiling: WakeCeiling | null }>

export function writeCeiling(txn: NotificationTxn, command: CeilingCommand): null {
  txn.putCeiling(command.recipient, command.ceiling)
  return null
}

export type StrategyCommand = Readonly<{
  recipient: RecipientRef
  chosen: StrategyChoice
  at: Instant
}>

/** The switch: the next revision, counted from this instant. */
export function writeStrategy(txn: NotificationTxn, command: StrategyCommand): StrategyRecord {
  const revision = (txn.strategy(command.recipient)?.revision ?? 0) + 1
  const record = { chosen: command.chosen, revision, since: command.at }
  txn.putStrategy(command.recipient, record)
  txn.putStrategyFailure(command.recipient, null)
  return record
}

export type StrategyFailureCommand = Readonly<{
  recipient: RecipientRef
  failure: StrategyFailure | null
}>

export function writeStrategyFailure(txn: NotificationTxn, command: StrategyFailureCommand): null {
  txn.putStrategyFailure(command.recipient, command.failure)
  return null
}
