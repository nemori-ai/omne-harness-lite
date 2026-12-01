import type {
  Beat,
  BoxEntry,
  ClosedScope,
  DeliveryResult,
  DeliveryUnit,
  Destination,
  DestinationRef,
  EventFacts,
  EventTypeName,
  Instant,
  Marks,
  NotificationRecord,
  PullState,
  RecipientRef,
  SendIdentity,
  SourceName,
  StrategyRecord,
  Subscription,
  SubscriptionKey,
  UnitKind,
  StrategyFailure,
  WakeCeiling,
} from '@omne-harness/notification-contract'

export type SendRecord = Readonly<{
  identity: SendIdentity
  event: EventFacts
  /** The content comes from outside this system, as its type declared when it was accepted. */
  external: boolean
  acceptedAt: Instant
  recipients: readonly RecipientRef[]
}>

/** A unit with what its deliveries came to. Members and body never change after it is formed. */
export type StoredUnit = DeliveryUnit &
  Readonly<{
    attempts: number
    state: 'pending' | 'delivered' | 'stopped'
    dueAt: Instant
    last: DeliveryResult | null
  }>

export type UnitMembership = Readonly<{
  id: string
  destination: DestinationRef
  kind: UnitKind
  formedAt: Instant
}>

/** One tenant's facts inside one storage transaction. Synchronous: a script runs to completion in the storage worker. */
export interface NotificationTxn {
  send(source: SourceName, eventId: string): SendRecord | null
  insertSend(record: SendRecord): void
  replaceSend(record: SendRecord): void

  /** Every recipient of the tenant. The person is always among them. */
  recipients(): readonly RecipientRef[]
  ensureRecipient(recipient: RecipientRef): void

  subscriptionsFor(source: SourceName, type: EventTypeName): readonly Subscription[]
  subscriptionsIn(source: SourceName, scope: string): readonly Subscription[]
  closedScope(source: SourceName, scope: string): ClosedScope | null
  putClosedScope(record: ClosedScope): void
  expireSubscription(key: SubscriptionKey): void
  subscription(key: SubscriptionKey): Subscription | null
  subscriptionsOf(recipient: RecipientRef): readonly Subscription[]
  putSubscription(subscription: Subscription): void
  deleteSubscription(key: SubscriptionKey): void
  setBeat(recipient: RecipientRef, beat: Beat): void
  strategy(recipient: RecipientRef): StrategyRecord | null
  putStrategy(recipient: RecipientRef, record: StrategyRecord): void
  focus(recipient: RecipientRef): boolean
  putFocus(recipient: RecipientRef, on: boolean): void
  ceiling(recipient: RecipientRef): WakeCeiling | null
  putCeiling(recipient: RecipientRef, ceiling: WakeCeiling | null): void
  strategyFailure(recipient: RecipientRef): StrategyFailure | null
  putStrategyFailure(recipient: RecipientRef, failure: StrategyFailure | null): void

  nextSequence(): number
  notification(recipient: RecipientRef, identity: SendIdentity): NotificationRecord | null
  insertNotification(record: NotificationRecord): void
  setMarks(recipient: RecipientRef, identity: SendIdentity, marks: Marks): void
  sameKey(
    recipient: RecipientRef,
    source: SourceName,
    replaceKey: string,
  ): readonly NotificationRecord[]
  currentSequence(): number
  /** Unresolved strong notifications past a position that may be pushed and are in no strong unit of the destination, in inbox order. */
  pendingStrong(destination: DestinationRef, after: number): readonly BoxEntry[]
  unresolved(recipient: RecipientRef): readonly BoxEntry[]

  destinations(recipient: RecipientRef): readonly Destination[]
  putDestination(destination: Destination): void
  deleteDestination(ref: DestinationRef): void

  unit(id: string): StoredUnit | null
  putUnit(unit: StoredUnit): void
  noteMembers(unit: UnitMembership, members: readonly SendIdentity[]): void
  lastUnitAt(destination: DestinationRef, identity: SendIdentity): Instant | null
  recentUnits(recipient: RecipientRef, limit: number): readonly Instant[]

  reminded(recipient: RecipientRef, item: string): boolean
  insertReminder(recipient: RecipientRef, item: string, at: Instant): void

  putPullState(state: PullState): void
}

/** The unit a channel sees: what was fixed when it was formed, without the record of its deliveries. */
export function unitOf(stored: StoredUnit): DeliveryUnit {
  const { id, destination, kind, members, body, formedAt, depth } = stored
  return { id, destination, kind, members, body, formedAt, depth }
}
