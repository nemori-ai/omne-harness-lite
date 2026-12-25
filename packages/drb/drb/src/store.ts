import type {
  Feed,
  Instant,
  Intent,
  Keeps,
  Kept,
  Listed,
  ListQuery,
  OutboxItem,
  PendingSettle,
  Written,
} from '@omne-harness/drb-contract'
import type { AdjustResult, Drb, DrbId, RecordEntry, TenantId } from '@omne-harness/drb-contract'
import type { AttachCommand, AttachEndCommand, AttachResult } from './transactions/attach.ts'
import type { CloseCommand, CloseResult, PendingCommand } from './transactions/close.ts'
import type {
  AdjustCommand,
  CreateCommand,
  CreateResult,
  SleepCommand,
  SleepResult,
} from './transactions/manage.ts'
import type {
  NoteCommand,
  NoteResult,
  OperationCommand,
  OperationResult,
} from './transactions/operate.ts'
import type { AdoptCommand, AdoptResult } from './transactions/select.ts'
import type { SubscriptionCommand, SubscriptionResult } from './transactions/subscribe.ts'
import type { AdoptedSelection, OperationEntry, RequestRecord } from './txn.ts'

/** What a commit answered. `unknown`: it is not known whether the facts were written. */
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | Readonly<{ kind: 'rolled-back' }>
  | Readonly<{ kind: 'unknown' }>

/** A read either returns the facts or says it could not read. It never answers empty instead. */
export type StoreRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

/** The repository, in the words of the domain. Each write is one commit of one tenant and runs one script. */
export interface DrbStore {
  create(tenant: TenantId, command: CreateCommand): Promise<StoreAnswer<CreateResult>>
  adjust(tenant: TenantId, command: AdjustCommand): Promise<StoreAnswer<AdjustResult>>
  sleep(tenant: TenantId, command: SleepCommand): Promise<StoreAnswer<SleepResult>>
  operation(tenant: TenantId, command: OperationCommand): Promise<StoreAnswer<OperationResult>>
  note(tenant: TenantId, command: NoteCommand): Promise<StoreAnswer<NoteResult>>
  close(tenant: TenantId, command: CloseCommand): Promise<StoreAnswer<CloseResult>>
  pending(tenant: TenantId, command: PendingCommand): Promise<StoreAnswer<null>>
  dropOutbox(tenant: TenantId, id: string): Promise<StoreAnswer<null>>
  attach(tenant: TenantId, command: AttachCommand): Promise<StoreAnswer<AttachResult>>
  keep(tenant: TenantId, keeps: readonly Keeps[]): Promise<StoreAnswer<null>>
  attachEnd(tenant: TenantId, command: AttachEndCommand): Promise<StoreAnswer<CloseResult | null>>
  adopt(tenant: TenantId, command: AdoptCommand): Promise<StoreAnswer<AdoptResult>>
  subscription(
    tenant: TenantId,
    command: SubscriptionCommand,
  ): Promise<StoreAnswer<SubscriptionResult>>

  request(
    tenant: TenantId,
    scope: string,
    request: string,
  ): Promise<StoreRead<RequestRecord | null>>
  get(tenant: TenantId, id: DrbId): Promise<StoreRead<Drb | null>>
  /** Every DRB of the tenant that is not deleted: what the member graph and a derivation are read from. */
  live(tenant: TenantId): Promise<StoreRead<readonly Drb[]>>
  list(tenant: TenantId, query: ListQuery): Promise<StoreRead<Listed>>
  onlyFor(tenant: TenantId, consumer: string): Promise<StoreRead<readonly Drb[]>>
  keptFor(tenant: TenantId): Promise<StoreRead<readonly string[]>>
  kept(tenant: TenantId, consumer: string): Promise<StoreRead<readonly Kept[]>>
  records(
    tenant: TenantId,
    drb: DrbId,
    after: number,
    limit: number,
  ): Promise<StoreRead<readonly RecordEntry[]>>
  /** The latest time of an entry of its record that is no sleep or wake; null when it has none. */
  touched(tenant: TenantId, drb: DrbId): Promise<StoreRead<Instant | null>>
  operations(tenant: TenantId, drb: DrbId): Promise<StoreRead<readonly OperationEntry[]>>
  outbox(tenant: TenantId): Promise<StoreRead<readonly OutboxItem[]>>
  pendingOf(tenant: TenantId, drb: DrbId): Promise<StoreRead<readonly PendingSettle[]>>
  /** Every settle of the tenant not finished yet, in the order they were first kept. */
  allPending(tenant: TenantId): Promise<StoreRead<readonly PendingSettle[]>>
  adoption(tenant: TenantId, key: string): Promise<StoreRead<AdoptedSelection | null>>
  usedBy(tenant: TenantId, consumer: string): Promise<StoreRead<readonly DrbId[]>>
  usersOf(tenant: TenantId, drb: DrbId): Promise<StoreRead<readonly string[]>>
  following(
    tenant: TenantId,
  ): Promise<
    StoreRead<
      Readonly<{ intents: readonly Intent[]; feeds: readonly Feed[]; written: readonly Written[] }>
    >
  >
}
