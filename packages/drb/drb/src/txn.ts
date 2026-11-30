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

/** What a commit owes another domain; it is handed over after the commit, and again after a restart. */
export type OutboxItem =
  | Readonly<{
      id: string
      kind: 'source-closed'
      drb: DrbId
      how: 'released' | 'deleted'
      at: Instant
    }>
  | Readonly<{
      id: string
      kind: 'member-life'
      holder: DrbId
      member: DrbId
      how: 'released' | 'deleted'
      at: Instant
    }>

/** A member whose kind has not finished what a sleep, a release or a delete asks of it. */
export type PendingSettle = Readonly<{
  drb: DrbId
  member: MemberId
  event: SettleEvent
  since: Instant
  reason: string
}>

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
