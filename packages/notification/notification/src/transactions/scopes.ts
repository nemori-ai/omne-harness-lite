import {
  recipientKey,
  UNMARKED,
  type ClosedScope,
  type Instant,
  type RecipientRef,
  type SendIdentity,
  type SendRequest,
  type SourceName,
} from '@omne-harness/notification-contract'
import type { NotificationTxn } from '../txn.ts'
import { ensureRecipient, type RecipientDefaults } from './destinations.ts'

export type CloseScopeCommand = Readonly<{
  request: SendRequest
  levels: ClosedScope['levels']
  defaults: RecipientDefaults
  now: Instant
}>

/** `event` closed the scope; when it was closed before, that may be another closing event than this one. */
export type CloseScopeResult =
  | Readonly<{
      kind: 'closed' | 'recalled'
      event: SendIdentity
      recipients: readonly RecipientRef[]
    }>
  | Readonly<{ kind: 'conflict' }>

export type PruneCommand = Readonly<{
  source: SourceName
  recipient: RecipientRef
  scopes: readonly string[]
}>

const onScope = (scope: string) => ({ kind: 'subject', equals: scope }) as const

/** Puts the closing notice in one recipient's inbox, unless it is there: one notice per scope and recipient. */
function boxNotice(
  txn: NotificationTxn,
  closed: ClosedScope,
  recipient: RecipientRef,
  defaults: RecipientDefaults,
  now: Instant,
): boolean {
  if (txn.notification(recipient, closed.event) !== null) return false
  ensureRecipient(txn, recipient, defaults)
  txn.insertNotification({
    identity: closed.event,
    recipient,
    sequence: txn.nextSequence(),
    level: closed.levels[recipient.kind],
    cause: { kind: 'subscription', scope: onScope(closed.scope), note: null },
    acceptedAt: now,
    marks: UNMARKED,
    replaceKey: null,
    quiet: false,
  })
  return true
}

/** The notice a write owes when it finds its scope closed. It joins the closing send's recipients. */
export function oweNotice(
  txn: NotificationTxn,
  closed: ClosedScope,
  recipient: RecipientRef,
  defaults: RecipientDefaults,
  now: Instant,
): void {
  if (!boxNotice(txn, closed, recipient, defaults, now)) return
  const send = txn.send(closed.event.source, closed.event.eventId)!
  txn.replaceSend({ ...send, recipients: [...send.recipients, recipient] })
}

/** What the scope's subscriptions brought that no unit has held yet: the notice replaces it. */
function supersedePending(txn: NotificationTxn, closed: ClosedScope, recipient: RecipientRef) {
  const destinations = txn.destinations(recipient)
  const held = (identity: SendIdentity) =>
    destinations.some(({ id }) => txn.lastUnitAt({ recipient, id }, identity) !== null)
  for (const entry of txn.unresolved(recipient)) {
    const { cause } = entry
    if (entry.source !== closed.source || cause.kind !== 'subscription') continue
    if (cause.scope.kind !== 'subject' || cause.scope.equals !== closed.scope) continue
    if (held(entry.identity)) continue
    txn.setMarks(recipient, entry.identity, { ...entry.marks, supersededBy: closed.event })
  }
}

function recipientsOf(subscriptions: readonly Readonly<{ recipient: RecipientRef }>[]) {
  const unique = new Map(subscriptions.map(({ recipient }) => [recipientKey(recipient), recipient]))
  return [...unique.values()]
}

/** One transaction: the scope is recorded closed, each subscriber's pending notifications on it are replaced by one notice, and its subscriptions end. */
export function closeScope(txn: NotificationTxn, command: CloseScopeCommand): CloseScopeResult {
  const { identity, event } = command.request
  const scope = event.subject ?? ''
  const known = txn.closedScope(identity.source, scope)
  if (known !== null) {
    const recipients = txn.send(known.event.source, known.event.eventId)?.recipients ?? []
    return { kind: 'recalled', event: known.event, recipients }
  }
  if (txn.send(identity.source, identity.eventId) !== null) return { kind: 'conflict' }
  const closed: ClosedScope = {
    source: identity.source,
    scope,
    event: identity,
    levels: command.levels,
    closedAt: command.now,
  }
  const subscriptions = txn.subscriptionsIn(identity.source, scope)
  const recipients = recipientsOf(subscriptions)
  txn.insertSend({ identity, event, external: false, acceptedAt: command.now, recipients })
  for (const recipient of recipients) {
    supersedePending(txn, closed, recipient)
    boxNotice(txn, closed, recipient, command.defaults, command.now)
  }
  for (const subscription of subscriptions) txn.deleteSubscription(subscription)
  txn.putClosedScope(closed)
  return { kind: 'closed', event: identity, recipients }
}

/** Ends one recipient's subscriptions on these scopes of a source, with no notice. Answers how many ended. */
export function pruneScopes(txn: NotificationTxn, command: PruneCommand): number {
  const scopes = new Set(command.scopes)
  const ended = txn
    .subscriptionsOf(command.recipient)
    .filter(
      ({ source, scope }) =>
        source === command.source && scope.kind === 'subject' && scopes.has(scope.equals),
    )
  for (const subscription of ended) txn.deleteSubscription(subscription)
  return ended.length
}
