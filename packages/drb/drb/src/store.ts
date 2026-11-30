import type { AdjustResult, Drb, DrbId, RecordEntry, TenantId } from '@omne-harness/drb-contract'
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
import type { OperationEntry, OutboxItem, PendingSettle } from './txn.ts'

/** What a commit answered. `unknown`: it is not known whether the facts were written. */
export type StoreAnswer<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | Readonly<{ kind: 'rolled-back' }>
  | Readonly<{ kind: 'unknown' }>

/** A read either returns the facts or says it could not read. It never answers empty instead. */
export type StoreRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

export type ListQuery = Readonly<{
  state: 'open' | 'released'
  /** Words that the title, the purpose or the scope must hold; empty: every DRB of the state. */
  text: string
  limit: number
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

  get(tenant: TenantId, id: DrbId): Promise<StoreRead<Drb | null>>
  /** Every DRB of the tenant that is not deleted: what the member graph and a derivation are read from. */
  live(tenant: TenantId): Promise<StoreRead<readonly Drb[]>>
  list(tenant: TenantId, query: ListQuery): Promise<StoreRead<readonly Drb[]>>
  records(
    tenant: TenantId,
    drb: DrbId,
    after: number,
    limit: number,
  ): Promise<StoreRead<readonly RecordEntry[]>>
  operations(tenant: TenantId, drb: DrbId): Promise<StoreRead<readonly OperationEntry[]>>
  outbox(tenant: TenantId): Promise<StoreRead<readonly OutboxItem[]>>
  pendingOf(tenant: TenantId, drb: DrbId): Promise<StoreRead<readonly PendingSettle[]>>
}
