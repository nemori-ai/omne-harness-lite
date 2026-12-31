import type {
  Beat,
  BoxEntry,
  DeliveryUnit,
  Destination,
  DestinationRef,
  EventTypeName,
  InboxPage,
  InboxQuery,
  Instant,
  Marks,
  NotificationRef,
  NotificationView,
  PullState,
  RecipientRef,
  SendIdentity,
  SourceName,
  StrategyFailure,
  StrategyRecord,
  WakeCeiling,
  Subscription,
  SubscriptionKey,
  TenantId,
} from '@omne-harness/notification-contract'
import type { AcceptCommand, AcceptResult } from './transactions/accept.ts'
import type {
  FormBeatCommand,
  FormResult,
  FormStrongCommand,
  RecordCommand,
  RecordResult,
  RemindCommand,
} from './transactions/deliver.ts'
import type { DestinationCommand, DestinationResultOf } from './transactions/destinations.ts'
import type { MarkCommand, MarkResult, SnoozeCommand, SnoozeResult } from './transactions/mark.ts'
import type { PullStateCommand } from './transactions/pull.ts'
import type { CloseScopeCommand, CloseScopeResult, PruneCommand } from './transactions/scopes.ts'
import type {
  BeatCommand,
  FocusCommand,
  CeilingCommand,
  StrategyCommand,
  StrategyFailureCommand,
  SubscribeCommand,
  SubscribeResult,
} from './transactions/subscribe.ts'
import type { SendRecord, StoredUnit } from './txn.ts'

export type NotWritten = Readonly<{ kind: 'rolled-back'; said?: string; lasting?: boolean }>

/** What a commit answered. `unknown`: it is not known whether the facts were written. `lasting`: the store would refuse the same write again. */
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | NotWritten
  | Readonly<{ kind: 'unknown' }>

/** A read either returns the facts or says it could not read. It never answers empty instead. */
export type StoreRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

export type DeliveryState = Readonly<{
  destinations: readonly Destination[]
  beats: readonly Readonly<{ recipient: RecipientRef; beat: Beat }>[]
  due: readonly StoredUnit[]
  failures: readonly Readonly<{ recipient: RecipientRef; failure: StrategyFailure }>[]
}>

export type SendView = Readonly<{
  record: SendRecord
  notifications: readonly Readonly<{ recipient: RecipientRef; marks: Marks }>[]
}>

/** The repository, in the words of the domain. Each write is one commit of one tenant and runs one script. */
export interface NotificationStore {
  accept(tenant: TenantId, command: AcceptCommand): Promise<StoreAnswer<AcceptResult>>
  mark(tenant: TenantId, command: MarkCommand): Promise<StoreAnswer<MarkResult>>
  snooze(tenant: TenantId, command: SnoozeCommand): Promise<StoreAnswer<SnoozeResult>>
  subscribe(tenant: TenantId, command: SubscribeCommand): Promise<StoreAnswer<SubscribeResult>>
  setBeat(tenant: TenantId, command: BeatCommand): Promise<StoreAnswer<null>>
  setStrategy(tenant: TenantId, command: StrategyCommand): Promise<StoreAnswer<StrategyRecord>>
  setFocus(tenant: TenantId, command: FocusCommand): Promise<StoreAnswer<null>>
  setCeiling(tenant: TenantId, command: CeilingCommand): Promise<StoreAnswer<null>>
  noteStrategyFailure(tenant: TenantId, command: StrategyFailureCommand): Promise<StoreAnswer<null>>
  destination<C extends DestinationCommand>(
    tenant: TenantId,
    command: C,
  ): Promise<StoreAnswer<DestinationResultOf<C>>>
  formStrong(tenant: TenantId, command: FormStrongCommand): Promise<StoreAnswer<FormResult>>
  formBeat(tenant: TenantId, command: FormBeatCommand): Promise<StoreAnswer<FormResult>>
  remind(tenant: TenantId, command: RemindCommand): Promise<StoreAnswer<readonly DeliveryUnit[]>>
  recordDelivery(tenant: TenantId, command: RecordCommand): Promise<StoreAnswer<RecordResult>>
  setPullState(tenant: TenantId, command: PullStateCommand): Promise<StoreAnswer<null>>
  closeScope(tenant: TenantId, command: CloseScopeCommand): Promise<StoreAnswer<CloseScopeResult>>
  prune(tenant: TenantId, command: PruneCommand): Promise<StoreAnswer<number>>

  send(tenant: TenantId, identity: SendIdentity): Promise<StoreRead<SendView | null>>
  /** One page of an inbox in the order of acceptance. */
  box(tenant: TenantId, query: InboxQuery): Promise<StoreRead<InboxPage>>
  notification(tenant: TenantId, ref: NotificationRef): Promise<StoreRead<NotificationView | null>>
  subscription(tenant: TenantId, key: SubscriptionKey): Promise<StoreRead<Subscription | null>>
  subscriptions(
    tenant: TenantId,
    recipient: RecipientRef,
  ): Promise<StoreRead<readonly Subscription[]>>
  tenantSubscriptions(tenant: TenantId): Promise<StoreRead<readonly Subscription[]>>
  beat(tenant: TenantId, recipient: RecipientRef): Promise<StoreRead<Beat>>
  strategy(tenant: TenantId, recipient: RecipientRef): Promise<StoreRead<StrategyRecord | null>>
  focus(tenant: TenantId, recipient: RecipientRef): Promise<StoreRead<boolean>>
  destinations(
    tenant: TenantId,
    recipient: RecipientRef,
  ): Promise<StoreRead<readonly Destination[]>>
  /** What the delivery has to look at now: every destination, every beat, the units that are due, every recipient's strategy failure. */
  delivery(tenant: TenantId, now: Instant): Promise<StoreRead<DeliveryState>>
  pendingStrong(
    tenant: TenantId,
    ref: DestinationRef,
    now: Instant,
  ): Promise<StoreRead<readonly BoxEntry[]>>
  unresolved(tenant: TenantId, recipient: RecipientRef): Promise<StoreRead<readonly BoxEntry[]>>
  subscriptionsFor(
    tenant: TenantId,
    source: SourceName,
    type: EventTypeName,
  ): Promise<StoreRead<readonly Subscription[]>>
  reminded(tenant: TenantId, recipient: RecipientRef): Promise<StoreRead<readonly string[]>>
  /** For each of these notifications the latest a unit held it, the latest `limit` units of the recipient and its strategy record. */
  attention(
    tenant: TenantId,
    recipient: RecipientRef,
    identities: readonly SendIdentity[],
    limit: number,
  ): Promise<StoreRead<AttentionFacts>>
  pullStates(tenant: TenantId): Promise<StoreRead<readonly PullState[]>>
}

export type AttentionFacts = Readonly<{
  lastUnitAt: readonly (Instant | null)[]
  recentUnits: readonly Instant[]
  strategy: StrategyRecord | null
  focus: boolean
  ceiling: WakeCeiling | null
  failure: StrategyFailure | null
}>
