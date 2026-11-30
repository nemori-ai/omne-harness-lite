import type { OutboxItem, PendingSettle } from '@omne-harness/drb-contract'
import type {
  Actor,
  Drb,
  DrbId,
  Instant,
  Json,
  MemberId,
  RecordEntry,
  RecordWhat,
  SettleEvent,
} from '@omne-harness/drb-contract'

export type RequestRecord = Readonly<{ intent: string; result: Json }>
/** An operation of the record with what became of its call: the call, `none` when none was made, null while not known. */
export type OperationEntry = Readonly<{ seq: number; call: string | 'none' | null }>

/** One tenant's facts inside one storage transaction. Synchronous: a script runs to completion in the storage worker. */
export interface DrbTxn {
  drb(id: DrbId): Drb | null
  putDrb(drb: Drb): void
  /** Every DRB of the tenant that is not deleted: the member graph. */
  live(): readonly Drb[]
  bumpGraph(): number

  appendRecord(drb: DrbId, at: Instant, by: Actor, what: RecordWhat): number
  records(drb: DrbId, after: number, limit: number): readonly RecordEntry[]
  operations(drb: DrbId): readonly OperationEntry[]
  dropRecords(drb: DrbId): void

  request(scope: string, request: string): RequestRecord | null
  putRequest(scope: string, request: string, record: RequestRecord): void

  putOutbox(item: OutboxItem): void
  outbox(): readonly OutboxItem[]
  dropOutbox(id: string): void

  pending(drb: DrbId): readonly PendingSettle[]
  putPending(pending: PendingSettle): void
  dropPending(drb: DrbId, member: MemberId, event: SettleEvent): void
}
