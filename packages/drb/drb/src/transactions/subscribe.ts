import {
  intentKey,
  refusal,
  standingOf,
  type DrbId,
  type Feed,
  type Instant,
  type Intent,
  type Refusal,
  type Written,
} from '@omne-harness/drb-contract'
import type { DrbTxn } from '../txn.ts'

export type SubscriptionCommand =
  | Readonly<{ kind: 'intend'; intent: Intent; feeds: readonly Feed[] }>
  | Readonly<{ kind: 'forget'; key: string; at: Instant }>
  /** The work named by `consumer` stopped reaching some DRBs: its intents on any other than `reached` end. */
  | Readonly<{ kind: 'leave'; consumer: string; reached: readonly DrbId[]; at: Instant }>
  | Readonly<{ kind: 'feeds'; feeds: readonly Feed[]; at: Instant }>
  /** Intents taken over from subscriptions that stood before intents were recorded: only those not there yet. */
  | Readonly<{ kind: 'adopt'; intents: readonly Intent[] }>
  | Readonly<{ kind: 'row'; row: Written }>
  | Readonly<{ kind: 'unrow'; key: string }>
export type SubscriptionResult =
  | Readonly<{ kind: 'done'; changed: number }>
  | Readonly<{ kind: 'refused'; refusal: Refusal<'not-found' | 'released'> }>

const CLOSED = {
  released: refusal('released', 'this DRB was released', 'derive makes a new one from it'),
  'not-found': refusal(
    'not-found',
    'no such DRB, or you may not see it',
    'list shows what is there',
  ),
} as const

/** Owes Notification a reconciling: written by every commit that can change what should stand, while the tenant follows anything. */
export function oweSubscriptions(txn: DrbTxn, at: Instant): void {
  if (txn.intents().length === 0 && txn.written().length === 0) return
  txn.putOutbox({ id: `subs:${String(txn.tick('subscriptions'))}`, kind: 'subscriptions', at })
}

/** Ends every intent on a DRB that closes, and owes the removal of what was written for its members. */
export function endIntentsOf(txn: DrbTxn, drb: DrbId, at: Instant): void {
  for (const intent of txn.intents()) if (intent.drb === drb) txn.dropIntent(intentKey(intent))
  txn.putOutbox({ id: `unsub:${drb}`, kind: 'unsubscribe-members', drb, at })
}

const done = (changed: number): SubscriptionResult => ({ kind: 'done', changed })

function intend(txn: DrbTxn, intent: Intent, feeds: readonly Feed[]): SubscriptionResult {
  const standing = standingOf(txn.drb(intent.drb) ?? undefined)
  if (standing !== 'awake' && standing !== 'sleeping')
    return { kind: 'refused', refusal: CLOSED[standing === 'released' ? 'released' : 'not-found'] }
  txn.putIntent(intent)
  for (const feed of feeds) txn.putFeed(feed)
  oweSubscriptions(txn, intent.at)
  return done(1)
}

function adopt(txn: DrbTxn, intents: readonly Intent[]): SubscriptionResult {
  const held = new Set(txn.intents().map(intentKey))
  const fresh = intents.filter(intent => !held.has(intentKey(intent)))
  for (const intent of fresh) txn.putIntent(intent)
  return done(fresh.length)
}

function leave(txn: DrbTxn, consumer: string, reached: readonly DrbId[]): number {
  const kept = new Set(reached)
  let dropped = 0
  for (const intent of txn.intents()) {
    const { recipient } = intent
    if (recipient.kind !== 'session' || recipient.consumer !== consumer) continue
    if (!kept.has(intent.drb) && txn.dropIntent(intentKey(intent))) dropped += 1
  }
  return dropped
}

/** What changed owes Notification a reconciling; what changed nothing owes none. */
function ended(txn: DrbTxn, changed: number, at: Instant): SubscriptionResult {
  if (changed > 0) oweSubscriptions(txn, at)
  return done(changed)
}

export function writeSubscription(txn: DrbTxn, command: SubscriptionCommand): SubscriptionResult {
  switch (command.kind) {
    case 'row':
      txn.putWritten(command.row)
      return done(1)
    case 'unrow':
      txn.dropWritten(command.key)
      return done(1)
    case 'intend':
      return intend(txn, command.intent, command.feeds)
    case 'adopt':
      return adopt(txn, command.intents)
    case 'feeds':
      for (const feed of command.feeds) txn.putFeed(feed)
      oweSubscriptions(txn, command.at)
      return done(0)
    case 'forget':
      return ended(txn, Number(txn.dropIntent(command.key)), command.at)
    case 'leave':
      return ended(txn, leave(txn, command.consumer, command.reached), command.at)
  }
}
