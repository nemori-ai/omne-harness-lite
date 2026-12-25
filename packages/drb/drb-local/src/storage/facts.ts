import { z } from 'zod'
import {
  drbSchema,
  feedKey,
  instantSchema,
  intentKey,
  placeOf,
  titleOf,
  wantedKey,
  type Drb,
  type DrbId,
  type Instant,
  type Listed,
  type ListQuery,
  type PendingSettle,
  type RecordEntry,
} from '@omne-harness/drb-contract'
import { stillUsing, type DrbTxn, type OperationEntry } from '@omne-harness/drb'
import type { QueryRows, SqlValue } from '@omne-harness/sql-contract/worker'
import {
  adoptedSelectionSchema,
  feedSchema,
  intentSchema,
  keptSchema,
  outboxItemSchema,
  writtenSchema,
  pendingSettleSchema,
  recordEntrySchema,
  requestRecordSchema,
  ROW_LIMIT,
} from './schema.ts'

/** What both the participant and the read handler are given: one statement at a time, inside one transaction. */
export type SqlPort = Readonly<{ execute(sql: string, params: readonly SqlValue[]): QueryRows }>

const text = z.string()
const count = z.bigint().or(z.number())

/** Runs a SELECT with the row limit. A result that reaches past the limit fails instead of being cut. */
export function select(port: SqlPort, sql: string, params: readonly SqlValue[]): QueryRows['rows'] {
  const found = port.execute(`${sql} LIMIT ${String(ROW_LIMIT + 1)}`, params).rows
  if (found.length > ROW_LIMIT) throw new Error('more rows than one statement may return')
  return found
}

/** Every stored row is parsed where it is read: a row that does not fit its schema fails the read. */
const parsed = <T>(schema: z.ZodType<T>, cell: unknown): T =>
  schema.parse(JSON.parse(text.parse(cell)))
function rows<T>(port: SqlPort, schema: z.ZodType<T>, sql: string, params: readonly SqlValue[]) {
  return select(port, sql, params).map(row => parsed(schema, row[0]))
}
const one = <T>(found: readonly T[]): T | null => found[0] ?? null

const hayOf = ({ definition }: Drb) =>
  `${titleOf(definition)}\n${definition.purpose}\n${definition.scope}`.toLowerCase()

const PUT_DRB =
  'INSERT INTO drb_drbs (id, state, updated_at, hay, only_for, record) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET state = excluded.state, updated_at = excluded.updated_at, hay = excluded.hay, only_for = excluded.only_for, record = excluded.record'
const rowOf = (drb: Drb): SqlValue[] => [
  drb.id,
  drb.life.state,
  drb.updatedAt,
  hayOf(drb),
  drb.definition.onlyFor ?? null,
  JSON.stringify(drb),
]

type Statement = Readonly<{ sql: string; params: SqlValue[] }>

function matching({ state, text }: ListQuery): Statement {
  const words = text.toLowerCase().split(/\s+/u).filter(Boolean)
  return {
    sql: ['state = ?', ...words.map(() => 'instr(hay, ?) > 0')].join(' AND '),
    params: [state, ...words],
  }
}

/** The list of one state, the latest first. A DRB only for one consumer is given only while in use, to who asks for those too. */
export function listStatement(query: ListQuery): Statement {
  const { sql, params } = matching(query)
  const named = query.unnamed === true && query.state === 'open' ? '' : ' AND only_for IS NULL'
  return {
    sql: `SELECT record FROM drb_drbs WHERE ${sql}${named} ORDER BY updated_at DESC, rowid ASC LIMIT ?`,
    params: [...params, Math.max(0, Math.min(query.limit, ROW_LIMIT))],
  }
}

export function unnamedStatement(query: ListQuery): Statement {
  const { sql, params } = matching(query)
  return {
    sql: `SELECT count(*) FROM drb_drbs WHERE only_for IS NOT NULL AND ${sql} LIMIT 1`,
    params,
  }
}

export function listOf(port: SqlPort, query: ListQuery): Listed {
  const { sql, params } = listStatement(query)
  const drbs = port.execute(sql, params).rows.map(row => parsed(drbSchema, row[0]))
  if (query.unnamed === true || query.state !== 'open') return { drbs, unnamed: 0 }
  const left = unnamedStatement(query)
  const [row] = port.execute(left.sql, left.params).rows
  return { drbs, unnamed: Number(count.parse(row?.[0])) }
}

export const ONLY_FOR =
  "SELECT record FROM drb_drbs WHERE only_for = ? AND state = 'open' ORDER BY rowid"
export const onlyForOf = (port: SqlPort, consumer: string): Drb[] =>
  rows(port, drbSchema, ONLY_FOR, [consumer])

/** The operations of a record with what became of the call of each: the call, `none`, or null while not known. */
export function operationsOf(entries: readonly RecordEntry[]): OperationEntry[] {
  const calls = new Map<number, string>()
  for (const { what } of entries) {
    if (what.kind === 'call') calls.set(what.of, what.call)
    if (what.kind === 'no-call') calls.set(what.of, 'none')
  }
  return entries
    .filter(entry => entry.what.kind === 'operation')
    .map(({ seq }) => ({ seq, call: calls.get(seq) ?? null }))
}

export function touchedOf(port: SqlPort, drb: DrbId): Instant | null {
  const [row] = port.execute(
    "SELECT max(json_extract(record, '$.at')) FROM drb_records WHERE drb = ? AND kind NOT IN ('slept', 'woke') LIMIT 1",
    [drb],
  ).rows
  return instantSchema.nullable().parse(row?.[0] ?? null)
}

export function allPendingOf(port: SqlPort): PendingSettle[] {
  return rows(port, pendingSettleSchema, 'SELECT record FROM drb_pending ORDER BY rowid', [])
}

const marks = (port: SqlPort, sql: string, param: string) =>
  select(port, sql, [param]).map(([drb, consumer, kind]) => ({
    drb: text.parse(drb),
    consumer: text.parse(consumer),
    used: kind === 'used',
  }))
const MARKS = "SELECT drb, json_extract(record, '$.what.consumer'), kind FROM drb_records WHERE"

export function usedByOf(port: SqlPort, consumer: string): string[] {
  const sql = `${MARKS} kind IN ('used', 'left') AND json_extract(record, '$.what.consumer') = ? ORDER BY drb, seq`
  return stillUsing(marks(port, sql, consumer)).map(pair => pair.drb)
}

export function usersOfDrb(port: SqlPort, drb: string): string[] {
  const sql = `${MARKS} drb = ? AND kind IN ('used', 'left') ORDER BY seq`
  return stillUsing(marks(port, sql, drb)).map(pair => pair.consumer)
}

export const keptForOf = (port: SqlPort): string[] =>
  select(port, 'SELECT DISTINCT consumer FROM drb_kept ORDER BY consumer', []).map(([consumer]) =>
    text.parse(consumer),
  )

const recordsSql = (where: string) =>
  `SELECT record FROM drb_records WHERE drb = ? AND ${where} ORDER BY seq`

const keptFacts = (port: SqlPort): Pick<DrbTxn, 'kept' | 'putKept' | 'dropKept'> => ({
  kept: consumer =>
    rows(port, keptSchema, 'SELECT record FROM drb_kept WHERE consumer = ? ORDER BY place', [
      consumer,
    ]),
  putKept(consumer, kept) {
    port.execute(
      'INSERT INTO drb_kept (consumer, place, record) VALUES (?, ?, ?) ON CONFLICT(consumer, place) DO UPDATE SET record = excluded.record',
      [consumer, placeOf(kept.ref), JSON.stringify(kept)],
    )
  },
  dropKept(consumer, place) {
    port.execute('DELETE FROM drb_kept WHERE consumer = ? AND place = ?', [consumer, place])
  },
})

/** One tenant's facts over one SQL transaction. The scripts of the domain run on it unchanged. */
export function sqlTxn(port: SqlPort): DrbTxn {
  return {
    drb: id => one(rows(port, drbSchema, 'SELECT record FROM drb_drbs WHERE id = ?', [id])),
    putDrb(drb) {
      port.execute(PUT_DRB, rowOf(drb))
    },
    live: () =>
      rows(
        port,
        drbSchema,
        "SELECT record FROM drb_drbs WHERE state <> 'deleted' ORDER BY rowid",
        [],
      ),
    bumpGraph() {
      const [row] = port.execute(
        "INSERT INTO drb_graph (name, version) VALUES ('members', 1) ON CONFLICT(name) DO UPDATE SET version = version + 1 RETURNING version",
        [],
      ).rows
      return Number(count.parse(row?.[0]))
    },
    appendRecord(drb, at, by, what) {
      const [row] = port.execute(
        'UPDATE drb_drbs SET last_seq = last_seq + 1 WHERE id = ? RETURNING last_seq',
        [drb],
      ).rows
      if (row === undefined) throw new Error('a record is appended only to a DRB that is stored')
      const seq = Number(count.parse(row[0]))
      const entry: RecordEntry = { drb, seq, at, by, what }
      port.execute('INSERT INTO drb_records (drb, seq, kind, record) VALUES (?, ?, ?, ?)', [
        drb,
        seq,
        what.kind,
        JSON.stringify(entry),
      ])
      return seq
    },
    records: (drb, after, limit) =>
      port
        .execute(`${recordsSql('seq > ?')} LIMIT ?`, [drb, after, Math.min(limit, ROW_LIMIT)])
        .rows.map(row => parsed(recordEntrySchema, row[0])),
    operations: (drb: DrbId) =>
      operationsOf(
        rows(port, recordEntrySchema, recordsSql("kind IN ('operation', 'call', 'no-call')"), [
          drb,
        ]),
      ),
    dropRecords(drb) {
      port.execute('DELETE FROM drb_records WHERE drb = ?', [drb])
    },
    ...keptFacts(port),
    request: (scope, request) =>
      one(
        rows(
          port,
          requestRecordSchema,
          'SELECT record FROM drb_requests WHERE scope = ? AND request = ?',
          [scope, request],
        ),
      ),
    putRequest(scope, request, record) {
      port.execute(
        'INSERT INTO drb_requests (scope, request, record) VALUES (?, ?, ?) ON CONFLICT(scope, request) DO UPDATE SET record = excluded.record',
        [scope, request, JSON.stringify(record)],
      )
    },
    adoption: key =>
      one(
        rows(port, adoptedSelectionSchema, 'SELECT record FROM drb_adoptions WHERE key = ?', [key]),
      ),
    putAdoption(key, adoption) {
      port.execute('INSERT INTO drb_adoptions (key, drb, record) VALUES (?, ?, ?)', [
        key,
        adoption.drb,
        JSON.stringify(adoption),
      ])
    },
    dropAdoptions(drb) {
      port.execute('DELETE FROM drb_adoptions WHERE drb = ?', [drb])
    },
    intents: () => rows(port, intentSchema, 'SELECT record FROM drb_intents ORDER BY rowid', []),
    putIntent(intent) {
      port.execute(
        'INSERT INTO drb_intents (key, drb, record) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET record = excluded.record',
        [intentKey(intent), intent.drb, JSON.stringify(intent)],
      )
    },
    dropIntent: key =>
      port.execute('DELETE FROM drb_intents WHERE key = ? RETURNING key', [key]).rows.length > 0,
    feeds: () => rows(port, feedSchema, 'SELECT record FROM drb_feeds ORDER BY rowid', []),
    putFeed(feed) {
      port.execute(
        'INSERT INTO drb_feeds (key, record) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET record = excluded.record',
        [feedKey(feed.within, feed.member), JSON.stringify(feed)],
      )
    },
    written: () => rows(port, writtenSchema, 'SELECT record FROM drb_written ORDER BY rowid', []),
    putWritten(row) {
      port.execute(
        'INSERT INTO drb_written (key, record) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET record = excluded.record',
        [wantedKey(row), JSON.stringify(row)],
      )
    },
    dropWritten(key) {
      port.execute('DELETE FROM drb_written WHERE key = ?', [key])
    },
    tick(name) {
      const [row] = port.execute(
        'INSERT INTO drb_graph (name, version) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET version = version + 1 RETURNING version',
        [`tick:${name}`],
      ).rows
      return Number(count.parse(row?.[0]))
    },
    putOutbox(item) {
      port.execute(
        'INSERT INTO drb_outbox (id, record) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET record = excluded.record',
        [item.id, JSON.stringify(item)],
      )
    },
    outbox: () => rows(port, outboxItemSchema, 'SELECT record FROM drb_outbox ORDER BY rowid', []),
    dropOutbox(id) {
      port.execute('DELETE FROM drb_outbox WHERE id = ?', [id])
    },
    pending: drb =>
      rows(
        port,
        pendingSettleSchema,
        'SELECT record FROM drb_pending WHERE drb = ? ORDER BY rowid',
        [drb],
      ),
    putPending(pending) {
      port.execute(
        'INSERT INTO drb_pending (drb, member, event, record) VALUES (?, ?, ?, ?) ON CONFLICT(drb, member, event) DO UPDATE SET record = excluded.record',
        [pending.drb, pending.member, pending.event, JSON.stringify(pending)],
      )
    },
    dropPending(drb, member, event) {
      port.execute('DELETE FROM drb_pending WHERE drb = ? AND member = ? AND event = ?', [
        drb,
        member,
        event,
      ])
    },
  }
}
