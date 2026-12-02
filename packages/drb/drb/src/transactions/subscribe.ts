import {
  intentKey,
  refusal,
  standingOf,
  wantedKey,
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
  /** A session stopped reaching some DRBs: its intents on any other than `reached` end. */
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

export function writeSubscription(txn: DrbTxn, command: SubscriptionCommand): SubscriptionResult {
  if (command.kind === 'row') txn.putWritten(command.row)
  if (command.kind === 'unrow') txn.dropWritten(command.key)
  if (command.kind === 'row' || command.kind === 'unrow') return { kind: 'done', changed: 1 }
  if (command.kind === 'intend') {
    const standing = standingOf(txn.drb(command.intent.drb) ?? undefined)
    if (standing !== 'awake' && standing !== 'sleeping')
      return {
        kind: 'refused',
        refusal: CLOSED[standing === 'released' ? 'released' : 'not-found'],
      }
    txn.putIntent(command.intent)
    for (const feed of command.feeds) txn.putFeed(feed)
    oweSubscriptions(txn, command.intent.at)
    return { kind: 'done', changed: 1 }
  }
  if (command.kind === 'adopt') {
    const held = new Set(txn.intents().map(intentKey))
    const fresh = command.intents.filter(intent => !held.has(intentKey(intent)))
    for (const intent of fresh) txn.putIntent(intent)
    return { kind: 'done', changed: fresh.length }
  }
  let changed = 0
  if (command.kind === 'forget') changed = txn.dropIntent(command.key) ? 1 : 0
  if (command.kind === 'feeds') for (const feed of command.feeds) txn.putFeed(feed)
  if (command.kind === 'leave') {
    const kept = new Set(command.reached)
    for (const intent of txn.intents()) {
      const theirs =
        intent.recipient.kind === 'session' && intent.recipient.consumer === command.consumer
      if (theirs && !kept.has(intent.drb) && txn.dropIntent(intentKey(intent))) changed += 1
    }
  }
  if (changed > 0 || command.kind === 'feeds') oweSubscriptions(txn, command.at)
  return { kind: 'done', changed }
}

export const writtenKey = (row: Pick<Written, 'recipient' | 'target'>): string => wantedKey(row)
