import { DRB_KIND } from '@omne-harness/drb-contract'
import type {
  Feed,
  Intent,
  Lacking,
  OutboxItem,
  PendingSettle,
  Written,
} from '@omne-harness/drb-contract'
import type {
  Actor,
  Derived,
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
/** What one DRB gave a consumer under one key: kept until the DRB is deleted. */
export type AdoptedSelection = Derived &
  Readonly<{ drb: DrbId; revision: number; lacking: readonly Lacking[] }>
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

  adoption(key: string): AdoptedSelection | null
  putAdoption(key: string, adoption: AdoptedSelection): void
  dropAdoptions(drb: DrbId): void

  putOutbox(item: OutboxItem): void
  outbox(): readonly OutboxItem[]
  dropOutbox(id: string): void

  intents(): readonly Intent[]
  putIntent(intent: Intent): void
  dropIntent(key: string): boolean
  feeds(): readonly Feed[]
  putFeed(feed: Feed): void
  written(): readonly Written[]
  putWritten(row: Written): void
  dropWritten(key: string): void
  tick(name: string): number

  pending(drb: DrbId): readonly PendingSettle[]
  putPending(pending: PendingSettle): void
  dropPending(drb: DrbId, member: MemberId, event: SettleEvent): void
}

/** The member graph with each deleted DRB that this one still holds: it says yet what it keeps from being written. */
export function graphUnder(txn: DrbTxn, id: DrbId): ReadonlyMap<DrbId, Drb> {
  const graph = new Map(graphOf(txn))
  const seen = new Set<DrbId>()
  const visit = (at: DrbId): void => {
    if (seen.has(at)) return
    seen.add(at)
    const drb = graph.get(at) ?? txn.drb(at)
    if (drb === null) return
    graph.set(at, drb)
    for (const { ref } of [...drb.definition.members, ...(drb.definition.kept ?? [])])
      if (ref.kind === DRB_KIND) visit(ref.identity as DrbId)
  }
  visit(id)
  return graph
}

/** The member graph of the tenant the transaction is in, by identity. */
export const graphOf = (txn: DrbTxn): ReadonlyMap<DrbId, Drb> =>
  new Map(txn.live().map(each => [each.id, each]))
