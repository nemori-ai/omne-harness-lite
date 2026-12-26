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
  ResourceRef,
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
  /** The DRBs in use that hold this one as a member: the edges of the member graph the other way. One that nobody selects any more holds nothing for anybody. */
  holders(id: DrbId): readonly Drb[]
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

/** The member graph around these DRBs: all that holds them, and all that any of those hold or held. A deleted one is in it, for what it keeps from being written yet. */
export function graphAround(txn: DrbTxn, ids: readonly DrbId[]): ReadonlyMap<DrbId, Drb> {
  const around = new Set(ids)
  for (const id of around) for (const holder of txn.holders(id)) around.add(holder.id)
  const graph = new Map<DrbId, Drb>()
  for (const id of around) {
    const drb = txn.drb(id)
    if (drb === null) continue
    graph.set(id, drb)
    for (const inner of drbsIn([...drb.definition.members, ...(drb.definition.kept ?? [])]))
      around.add(inner)
  }
  return graph
}

/** The DRBs among these members. */
export const drbsIn = (members: readonly Readonly<{ ref: ResourceRef }>[]): readonly DrbId[] =>
  members.flatMap(({ ref }) => (ref.kind === DRB_KIND ? [ref.identity as DrbId] : []))
