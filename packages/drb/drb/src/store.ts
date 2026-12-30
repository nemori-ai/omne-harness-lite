import type {
  Feed,
  Instant,
  Intent,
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

export type NotWritten = Readonly<{ kind: 'rolled-back'; said?: string; lasting?: boolean }>

/** What a commit answered. `unknown`: it is not known whether the facts were written. `lasting`: the store would refuse the same write again. */
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | NotWritten
  | Readonly<{ kind: 'unknown' }>

/** A read either returns the facts or says it could not read. It never answers empty instead. */
export type StoreRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

export type RecordedUse = Readonly<{ seq: number; consumers: readonly string[] }>
export type InUse = Readonly<{
  id: DrbId
  onlyFor: boolean
  sleeping: boolean
  idles: boolean
  users: readonly string[]
}>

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
  attachEnd(tenant: TenantId, command: AttachEndCommand): Promise<StoreAnswer<null>>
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
  /** The member graph around these DRBs: what is asked of a DRB is read from it, however many others the tenant has. */
  around(tenant: TenantId, ids: readonly DrbId[]): Promise<StoreRead<readonly Drb[]>>
  /** The next DRBs in use after this one, by identity; none after the last. One only for one consumer that nobody selects any more is left out. */
  inUse(tenant: TenantId, after: DrbId | null): Promise<StoreRead<readonly InUse[]>>
  list(tenant: TenantId, query: ListQuery): Promise<StoreRead<Listed>>
  onlyFor(tenant: TenantId, consumer: string): Promise<StoreRead<readonly Drb[]>>
  records(
    tenant: TenantId,
    drb: DrbId,
    after: number,
    limit: number,
  ): Promise<StoreRead<readonly RecordEntry[]>>
  touched(tenant: TenantId, drb: DrbId): Promise<StoreRead<Instant | null>>
  operations(tenant: TenantId, drb: DrbId): Promise<StoreRead<readonly OperationEntry[]>>
  outbox(tenant: TenantId): Promise<StoreRead<readonly OutboxItem[]>>
  pendingOf(tenant: TenantId, drb: DrbId): Promise<StoreRead<readonly PendingSettle[]>>
  /** Every settle of the tenant not finished yet, in the order they were first kept. */
  allPending(tenant: TenantId): Promise<StoreRead<readonly PendingSettle[]>>
  adoption(tenant: TenantId, key: string): Promise<StoreRead<AdoptedSelection | null>>
  usedBy(tenant: TenantId, consumer: string): Promise<StoreRead<readonly DrbId[]>>
  users(tenant: TenantId, drb: DrbId): Promise<StoreRead<RecordedUse>>
  following(
    tenant: TenantId,
  ): Promise<
    StoreRead<
      Readonly<{ intents: readonly Intent[]; feeds: readonly Feed[]; written: readonly Written[] }>
    >
  >
}
