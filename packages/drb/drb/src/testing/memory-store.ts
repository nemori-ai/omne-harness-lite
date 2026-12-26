import { feedKey, intentKey, titleOf, touchedAt, wantedKey } from '@omne-harness/drb-contract'
import type {
  Feed,
  Intent,
  Listed,
  ListQuery,
  OutboxItem,
  PendingSettle,
  Written,
} from '@omne-harness/drb-contract'
import type {
  Actor,
  Drb,
  DrbId,
  Instant,
  MemberId,
  RecordEntry,
  RecordWhat,
  SettleEvent,
  TenantId,
} from '@omne-harness/drb-contract'
import type { DrbStore, InUse, StoreAnswer, StoreRead } from '../store.ts'
import { attach, endAttach } from '../transactions/attach.ts'
import { closeDrb, dropOutbox, writePending } from '../transactions/close.ts'
import { adjustDrb, createDrb, sleepDrb } from '../transactions/manage.ts'
import { noteRecord, recordOperation } from '../transactions/operate.ts'
import { adoptSelection } from '../transactions/select.ts'
import {
  drbsIn,
  graphAround,
  type AdoptedSelection,
  type DrbTxn,
  type OperationEntry,
  type RequestRecord,
} from '../txn.ts'
import { writeSubscription } from '../transactions/subscribe.ts'
import { marksOf, stillUsing } from '../use-records.ts'

export type TenantFacts = {
  drbs: Map<DrbId, Drb>
  graph: number
  records: Map<DrbId, RecordEntry[]>
  seqs: Map<DrbId, number>
  requests: Map<string, RequestRecord>
  outbox: Map<string, OutboxItem>
  pending: Map<string, PendingSettle>
  adoptions: Map<string, AdoptedSelection>
  intents: Map<string, Intent>
  feeds: Map<string, Feed>
  written: Map<string, Written>
  ticks: Map<string, number>
}

export const emptyFacts = (): TenantFacts => ({
  drbs: new Map(),
  graph: 0,
  records: new Map(),
  seqs: new Map(),
  requests: new Map(),
  outbox: new Map(),
  pending: new Map(),
  adoptions: new Map(),
  intents: new Map(),
  feeds: new Map(),
  written: new Map(),
  ticks: new Map(),
})

const pendingKey = (drb: DrbId, member: MemberId, event: SettleEvent) =>
  JSON.stringify([drb, member, event])

/** The operations of a record with what became of the call of each. */
export function operationsIn(records: readonly RecordEntry[]): OperationEntry[] {
  const calls = new Map<number, string | 'none'>()
  for (const { what } of records) {
    if (what.kind === 'call') calls.set(what.of, what.call)
    if (what.kind === 'no-call') calls.set(what.of, 'none')
  }
  return records
    .filter(entry => entry.what.kind === 'operation')
    .map(({ seq }) => ({ seq, call: calls.get(seq) ?? null }))
}

export function memoryTxn(facts: TenantFacts): DrbTxn {
  const recordsOf = (drb: DrbId) => facts.records.get(drb) ?? []
  return {
    drb: id => facts.drbs.get(id) ?? null,
    putDrb: drb => void facts.drbs.set(drb.id, drb),
    holders: id =>
      [...facts.drbs.values()].filter(
        ({ life, definition }) =>
          life.state === 'open' && life.unused !== true && drbsIn(definition.members).includes(id),
      ),
    bumpGraph: () => (facts.graph += 1),
    appendRecord(drb: DrbId, at: Instant, by: Actor, what: RecordWhat) {
      const seq = (facts.seqs.get(drb) ?? 0) + 1
      facts.seqs.set(drb, seq)
      facts.records.set(drb, [...recordsOf(drb), { drb, seq, at, by, what }])
      return seq
    },
    records: (drb, after, limit) =>
      recordsOf(drb)
        .filter(entry => entry.seq > after)
        .slice(0, limit),
    operations: drb => operationsIn(recordsOf(drb)),
    dropRecords: drb => void facts.records.delete(drb),
    request: (scope, request) => facts.requests.get(JSON.stringify([scope, request])) ?? null,
    putRequest: (scope, request, record) =>
      void facts.requests.set(JSON.stringify([scope, request]), record),
    adoption: key => facts.adoptions.get(key) ?? null,
    putAdoption: (key, adoption) => void facts.adoptions.set(key, adoption),
    dropAdoptions(drb) {
      for (const [key, adoption] of facts.adoptions)
        if (adoption.drb === drb) facts.adoptions.delete(key)
    },
    intents: () => [...facts.intents.values()],
    putIntent: intent => void facts.intents.set(intentKey(intent), intent),
    dropIntent: key => facts.intents.delete(key),
    feeds: () => [...facts.feeds.values()],
    putFeed: feed => void facts.feeds.set(feedKey(feed.within, feed.member), feed),
    written: () => [...facts.written.values()],
    putWritten: row => void facts.written.set(wantedKey(row), row),
    dropWritten: key => void facts.written.delete(key),
    tick(name) {
      const next = (facts.ticks.get(name) ?? 0) + 1
      facts.ticks.set(name, next)
      return next
    },
    putOutbox: item => void facts.outbox.set(item.id, item),
    outbox: () => [...facts.outbox.values()],
    dropOutbox: id => void facts.outbox.delete(id),
    pending: drb => [...facts.pending.values()].filter(each => each.drb === drb),
    putPending: pending =>
      void facts.pending.set(pendingKey(pending.drb, pending.member, pending.event), pending),
    dropPending: (drb, member, event) => void facts.pending.delete(pendingKey(drb, member, event)),
  }
}

const matches = (drb: Drb, { state, text }: ListQuery) => {
  const { purpose, scope } = drb.definition
  const words = text.toLowerCase().split(/\s+/u).filter(Boolean)
  const hay = `${titleOf(drb.definition)}\n${purpose}\n${scope}`.toLowerCase()
  const { life } = drb
  if (life.state === 'open' && life.unused === true) return false
  return life.state === state && words.every(word => hay.includes(word))
}

function listIn(facts: TenantFacts, query: ListQuery): Listed {
  const found = [...facts.drbs.values()]
    .filter(drb => matches(drb, query))
    .sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))
  const named = found.filter(drb => drb.definition.onlyFor === undefined)
  if (query.state === 'released') return { drbs: named.slice(0, query.limit), unnamed: 0 }
  return query.unnamed === true
    ? { drbs: found.slice(0, query.limit), unnamed: 0 }
    : { drbs: named.slice(0, query.limit), unnamed: found.length - named.length }
}

const usersIn = (facts: TenantFacts, drb: DrbId): readonly string[] =>
  stillUsing(marksOf(facts.records.get(drb) ?? [])).map(pair => pair.consumer)

const PAGE = 2
/** A page is short, so that a caller that reads only the first one is found out. */
function inUseIn(facts: TenantFacts, after: DrbId | null): readonly InUse[] {
  return [...facts.drbs.values()]
    .flatMap(({ id, life, definition }) => {
      if (life.state !== 'open' || life.unused === true || id <= (after ?? '')) return []
      const sleeping = life.sleep === 'sleeping'
      const idles = definition.sleep.kind === 'idle'
      const onlyFor = definition.onlyFor !== undefined
      return [{ id, onlyFor, sleeping, idles, users: usersIn(facts, id) }]
    })
    .sort((a, b) => (a.id < b.id ? -1 : 1))
    .slice(0, PAGE)
}

export type MemoryStore = DrbStore &
  Readonly<{
    /** The next commit answers this instead of committing: `unknown` commits it all the same. */
    failNext(kind: 'rolled-back' | 'unknown'): void
    unreadable(on: boolean): void
    commits(): number
    facts(tenant: TenantId): TenantFacts
    /** Every DRB of the tenant that is not deleted. */
    stored(tenant: TenantId): readonly Drb[]
  }>

/** The repository in memory, empty or over facts another one had: every script runs on a copy of the tenant's facts that is kept only when it returns. */
export function createMemoryStore(
  from: ReadonlyMap<TenantId, TenantFacts> = new Map(),
): MemoryStore {
  const tenants = new Map(from)
  let failing: 'rolled-back' | 'unknown' | null = null
  let blind = false
  let commits = 0
  const factsOf = (tenant: TenantId) => {
    const found = tenants.get(tenant) ?? emptyFacts()
    tenants.set(tenant, found)
    return found
  }
  const copy = (facts: TenantFacts): TenantFacts => ({
    drbs: new Map(facts.drbs),
    graph: facts.graph,
    records: new Map(facts.records),
    seqs: new Map(facts.seqs),
    requests: new Map(facts.requests),
    outbox: new Map(facts.outbox),
    pending: new Map(facts.pending),
    adoptions: new Map(facts.adoptions),
    intents: new Map(facts.intents),
    feeds: new Map(facts.feeds),
    written: new Map(facts.written),
    ticks: new Map(facts.ticks),
  })
  async function commit<T>(tenant: TenantId, run: (txn: DrbTxn) => T): Promise<StoreAnswer<T>> {
    const fail = failing
    failing = null
    if (fail === 'rolled-back') return { kind: 'rolled-back' }
    const draft = copy(factsOf(tenant))
    const value = run(memoryTxn(draft))
    tenants.set(tenant, draft)
    commits += 1
    return fail === 'unknown' ? { kind: 'unknown' } : { kind: 'committed', value }
  }
  async function read<T>(
    tenant: TenantId,
    run: (txn: DrbTxn, facts: TenantFacts) => T,
  ): Promise<StoreRead<T>> {
    if (blind) return { kind: 'unavailable' }
    const facts = factsOf(tenant)
    return { kind: 'read', value: run(memoryTxn(facts), facts) }
  }
  return {
    create: (tenant, command) => commit(tenant, txn => createDrb(txn, command)),
    adjust: (tenant, command) => commit(tenant, txn => adjustDrb(txn, command)),
    sleep: (tenant, command) => commit(tenant, txn => sleepDrb(txn, command)),
    operation: (tenant, command) => commit(tenant, txn => recordOperation(txn, command)),
    note: (tenant, command) => commit(tenant, txn => noteRecord(txn, command)),
    close: (tenant, command) => commit(tenant, txn => closeDrb(txn, command)),
    pending: (tenant, command) => commit(tenant, txn => writePending(txn, command)),
    dropOutbox: (tenant, id) => commit(tenant, txn => dropOutbox(txn, { id })),
    attach: (tenant, command) => commit(tenant, txn => attach(txn, command)),
    attachEnd: (tenant, command) => commit(tenant, txn => endAttach(txn, command)),
    adopt: (tenant, command) => commit(tenant, txn => adoptSelection(txn, command)),
    subscription: (tenant, command) => commit(tenant, txn => writeSubscription(txn, command)),
    following: tenant =>
      read(tenant, txn => ({ intents: txn.intents(), feeds: txn.feeds(), written: txn.written() })),
    request: (tenant, scope, request) => read(tenant, txn => txn.request(scope, request)),
    get: (tenant, id) => read(tenant, txn => txn.drb(id)),
    around: (tenant, ids) => read(tenant, txn => [...graphAround(txn, ids).values()]),
    inUse: (tenant, after) => read(tenant, (_txn, facts) => inUseIn(facts, after)),
    list: (tenant, query) => read(tenant, (_txn, facts) => listIn(facts, query)),
    onlyFor: (tenant, consumer) =>
      read(tenant, (_txn, facts) =>
        [...facts.drbs.values()].filter(
          ({ life, definition }) =>
            life.state === 'open' && life.unused !== true && definition.onlyFor === consumer,
        ),
      ),
    records: (tenant, drb, after, limit) => read(tenant, txn => txn.records(drb, after, limit)),
    touched: (tenant, drb) =>
      read(tenant, (_txn, facts) => touchedAt(facts.records.get(drb) ?? [])),
    operations: (tenant, drb) => read(tenant, txn => txn.operations(drb)),
    outbox: tenant => read(tenant, txn => txn.outbox()),
    pendingOf: (tenant, drb) => read(tenant, txn => txn.pending(drb)),
    allPending: tenant => read(tenant, (_txn, facts) => [...facts.pending.values()]),
    adoption: (tenant, key) => read(tenant, txn => txn.adoption(key)),
    usedBy: (tenant, consumer) =>
      read(tenant, (_txn, facts) =>
        stillUsing(marksOf([...facts.records.values()].flat()))
          .filter(pair => pair.consumer === consumer)
          .map(pair => pair.drb as DrbId),
      ),
    users: (tenant, drb) =>
      read(tenant, (_txn, facts) => ({
        seq: facts.records.get(drb)?.at(-1)?.seq ?? 0,
        consumers: usersIn(facts, drb),
      })),
    failNext: kind => void (failing = kind),
    unreadable: on => void (blind = on),
    commits: () => commits,
    facts: factsOf,
    stored: tenant =>
      [...factsOf(tenant).drbs.values()].filter(drb => drb.life.state !== 'deleted'),
  }
}
