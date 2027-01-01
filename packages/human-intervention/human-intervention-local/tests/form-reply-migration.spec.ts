import { randomUUID } from 'node:crypto'
import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { expect, it } from 'vitest'
import { z } from 'zod'
import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'
import {
  RequestRecordSchema,
  hitlSqlMaterials,
  independentWaitSqlMaterials,
} from '@omne-harness/human-intervention-local'
import { json } from '../src/encoding.ts'
import { requestDdl, waitDdl } from '../src/relational-ddl.ts'
import { inspectRelations } from '../verification/relations.ts'
import { seed } from './seed.ts'
import { database, openWorld } from './world.ts'

const migrations = [...hitlSqlMaterials().migrations, ...independentWaitSqlMaterials().migrations]
const REBUILT = [
  {
    id: 'hitl-requests-form-reply-1',
    table: 'hi_decisions_v2',
    key: 'request_sequence',
    dependents: [],
    before: requestDdl,
  },
  {
    id: 'independent-state-form-reply-1',
    table: 'hi_wait_inbox_v2',
    key: 'wait_key',
    dependents: ['hi_wait_receipts_v2', 'hi_wait_pending_v2'],
    before: waitDdl,
  },
] as const
const HELD = REBUILT.flatMap(({ table, dependents }) => [table, ...dependents])
const FORM = '{"fields":[],"remember":false,"secretFields":[]}'
// kind, option, text, form: a reply fills the cell of its own kind and no other.
const KEPT_SHAPES = [
  ['selection', '"yes"', null, null],
  ['text', null, '"words"', null],
  ['decline', null, null, null],
  ['form', null, null, FORM],
] as const
const REFUSED_SHAPES = [
  ['form', null, null, null],
  ['form', '"yes"', null, FORM],
  ['form', null, '"words"', FORM],
  ['form', null, null, '[]'],
  ['form', null, null, 'not json'],
  ['selection', '"yes"', null, FORM],
  ['text', null, '"words"', FORM],
  ['decline', null, null, FORM],
  ['other', null, null, null],
] as const

const moduleOf = async (id: string) =>
  z
    .custom<MigrationModule>(value => typeof value === 'object' && value !== null)
    .parse((await import(migrations.find(item => item.id === id)?.moduleUrl ?? '')).default)
const cells = z.array(
  z.array(z.union([z.string(), z.bigint(), z.null(), z.instanceof(Uint8Array)])),
)
function port(db: DatabaseSync): MigrationPort {
  return {
    execute(sql, params) {
      const statement = db.prepare(sql)
      statement.setReadBigInts(true)
      statement.setReturnArrays(true)
      const columns = statement.columns().map(column => column.name)
      const bound = params.map(value => (typeof value === 'boolean' ? Number(value) : value))
      if (columns.length === 0) statement.run(...bound)
      return {
        columns,
        rows: columns.length ? cells.parse(statement.all(...bound)) : [],
        changes: 0n,
        lastInsertRowid: null,
      }
    },
  }
}

type Row = Record<string, SQLInputValue>
/** What later migrations added to the same tables, and the cells they added. */
const LATER = ['hitl-requests-from-platform-1', 'independent-state-from-platform-1']
const ADDED = new Set(['reply_form', 'from_platform'])
/** A row as the earlier shape of its table holds it: without the cells that came later. */
const asBefore = (row: Row): Row =>
  Object.fromEntries(Object.entries(row).filter(([column]) => !ADDED.has(column)))
const rowsOf = (db: DatabaseSync, table: string) =>
  db.prepare(`SELECT * FROM ${table} ORDER BY 1,2,3`).all() as Row[]
const counterOf = (db: DatabaseSync) =>
  db.prepare("SELECT seq FROM sqlite_sequence WHERE name='hi_wait_inbox_v2'").get()?.seq
/** What a rebuild has to keep: every row of the rebuilt tables and of the tables that point at them. */
const heldRows = (db: DatabaseSync) => HELD.map(table => rowsOf(db, table).map(asBefore))
/** Puts a database back into the shape the builds before the form reply left, with the same rows. */
function leaveAsBefore(db: DatabaseSync) {
  db.exec('BEGIN')
  for (const { id, table, dependents, before } of REBUILT) {
    const kept = [table, ...dependents].map(name => [name, rowsOf(db, name)] as const)
    for (const name of dependents.toReversed()) db.exec(`DELETE FROM ${name}`)
    db.exec(`DROP TABLE ${table}`)
    for (const sql of before)
      if (sql.startsWith(`CREATE TABLE ${table} `) || sql.includes(` ON ${table}(`)) db.exec(sql)
    for (const [name, rows] of kept)
      for (const row of rows.map(asBefore)) {
        const columns = Object.keys(row)
        db.prepare(
          `INSERT INTO ${name}(${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`,
        ).run(...Object.values(row))
      }
    db.prepare('DELETE FROM _sql_migration WHERE id=?').run(id)
  }
  for (const id of LATER) db.prepare('DELETE FROM _sql_migration WHERE id=?').run(id)
  db.exec('COMMIT')
}
async function recordsOf(root: string, refs: readonly unknown[]) {
  const world = await openWorld({ root })
  try {
    const records = []
    for (const ref of refs) {
      const read = await world.storage.read({
        domain: world.combination,
        handler: 'hitl.request-read',
        protocol: 'hitl-sql/2',
        requestKey: randomUUID(),
        input: json({ kind: 'request', ref, actorRef: 'owner' }),
      })
      if (read.kind !== 'read') throw new Error(JSON.stringify(read))
      records.push(RequestRecordSchema.parse(read.output))
    }
    return records
  } finally {
    await world.close()
  }
}

it.each(REBUILT)(
  'the $table rebuild says the form column is missing before it runs, finds it after, and then a reply fills the cell of its own kind only',
  async ({ id, table, key, before }) => {
    const rebuild = await moduleOf(id)
    const db = new DatabaseSync(':memory:', { enableForeignKeyConstraints: false })
    const insert = (ordinal: number, shape: readonly (string | null)[]) =>
      db
        .prepare(
          `INSERT INTO ${table}(tenant_ref,${key},card_ordinal,decision_id,submission_actor,submission_operation_id,reply_kind,option_id,reply_text,reply_form,basis_ref,commit_receipt)
 VALUES ('"tenant"',1,?,?,'"actor"','"operation"',?,?,?,?,'"basis"','"receipt"')`,
        )
        .run(ordinal, JSON.stringify(`decision-${ordinal}`), ...shape)
    try {
      for (const sql of before) db.exec(sql)
      expect(rebuild.verify(port(db))).toEqual({
        kind: 'failed',
        diagnostic: `column_missing: ${table}.reply_form`,
      })
      rebuild.up(port(db))
      expect(rebuild.verify(port(db))).toEqual({ kind: 'verified' })
      for (const [ordinal, shape] of KEPT_SHAPES.entries()) insert(ordinal, shape)
      for (const shape of REFUSED_SHAPES)
        expect(() => insert(9, shape), shape.join()).toThrow(/CHECK constraint failed/)
      expect(rowsOf(db, table).map(row => row.reply_kind)).toEqual(
        KEPT_SHAPES.map(([kind]) => kind),
      )
    } finally {
      db.close()
    }
  },
)

it('upgrades, through the real Worker, a domain an earlier build left with decided, delivered and consumed cards of every earlier reply kind', async () => {
  const { root, requests } = await seed()
  const refs = requests.map(record => record.ref)
  let db = database(root)
  db.exec('PRAGMA foreign_keys=ON')
  // The seed answers in text only: turn one decision into a selection and one into a decline, in both tables.
  const [selected, declined] = db
    .prepare('SELECT decision_id FROM hi_wait_inbox_v2 ORDER BY sequence LIMIT 2')
    .all()
    .map(row => row.decision_id)
  for (const table of ['hi_decisions_v2', 'hi_wait_inbox_v2']) {
    db.prepare(
      `UPDATE ${table} SET reply_kind='selection',option_id='"yes"',reply_text=NULL WHERE decision_id=?`,
    ).run(selected ?? null)
    db.prepare(`UPDATE ${table} SET reply_kind='decline',reply_text=NULL WHERE decision_id=?`).run(
      declined ?? null,
    )
  }
  expect(inspectRelations(db)).toEqual([])
  const rows = heldRows(db)
  expect(rows.map(held => held.length > 0)).toEqual(HELD.map(() => true))
  expect(new Set(rowsOf(db, 'hi_decisions_v2').map(row => row.reply_kind))).toEqual(
    new Set(['selection', 'text', 'decline']),
  )
  db.close()
  const read = await recordsOf(root, refs)

  db = database(root)
  db.exec('PRAGMA foreign_keys=ON')
  leaveAsBefore(db)
  expect(heldRows(db)).toEqual(rows)
  expect(() =>
    db.exec(
      "UPDATE hi_wait_inbox_v2 SET reply_kind='form',reply_text=NULL WHERE reply_kind='text'",
    ),
  ).toThrow(/CHECK constraint failed: reply_kind/)
  // A counter ahead of every row: an inbox number once given is not given again.
  db.exec("UPDATE sqlite_sequence SET seq=seq+7 WHERE name='hi_wait_inbox_v2'")
  const counter = counterOf(db)
  expect(counter).toBe(rowsOf(db, 'hi_wait_inbox_v2').length + 7)
  db.close()

  expect(await recordsOf(root, refs)).toEqual(read)

  db = database(root)
  db.exec('PRAGMA foreign_keys=ON')
  try {
    expect(heldRows(db)).toEqual(rows)
    expect(counterOf(db)).toBe(counter)
    expect(inspectRelations(db)).toEqual([])
    for (const { table } of REBUILT)
      expect(
        rowsOf(db, table).filter(row => row.reply_form !== null || row.from_platform !== null),
      ).toEqual([])
    expect(
      db
        .prepare('SELECT id FROM _sql_migration WHERE id IN (?,?) ORDER BY id')
        .all(...REBUILT.map(item => item.id))
        .map(row => row.id),
    ).toEqual(REBUILT.map(item => item.id))
    expect(
      db
        .prepare(
          "SELECT 1 FROM hi_wait_inbox_v2 INDEXED BY hi_wait_inbox_order_v2 WHERE tenant_ref='' LIMIT 0",
        )
        .all(),
    ).toEqual([])
  } finally {
    db.close()
  }
})
