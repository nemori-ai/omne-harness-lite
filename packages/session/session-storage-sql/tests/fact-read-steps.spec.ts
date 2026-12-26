import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { measureStatement } from '@omne-harness/sqlite-provider/testing'
import type { SqlCell, SqlValue } from '@omne-harness/sql-contract/worker'
import { describe, expect, it } from 'vitest'
import {
  BLOCK_SCHEMA,
  EXECUTION_RECORD_SCHEMA,
  FACT_BLOB_SCHEMA,
  UNSETTLED_SCHEMA,
} from '../src/worker/execution-record-schema.ts'
import { PUBLISHED_EVENTS, PUBLISHED_TO } from '../src/worker/execution-events.ts'
import { factsAfter } from '../src/worker/history-index.ts'
import { boundedReader } from '../src/worker/history-rows.ts'
import { DROP_OWN_COPIES } from '../src/worker/shared-blobs.ts'

const EXECUTIONS = 40
const FACTS_EACH = 400
const STEPS_A_READ = 2_000
const BUSY = ['t', 'x-7', 's'] as const

/** One session whose executions each published many facts; the store keeps no statistics, as a live one. */
function busySession() {
  const db = new DatabaseSync(':memory:')
  for (const statement of FACT_BLOB_SCHEMA) db.exec(statement)
  const insert = db.prepare(
    `INSERT INTO er_fact (tenant, session, pub, ord, execution, kind, eseq, op, kinds, event, body)
      VALUES ('t', 's', ?, 0, ?, 'k', ?, ?, '[]', x'01', x'00')`,
  )
  db.exec('BEGIN')
  let pub = 0
  for (let execution = 0; execution < EXECUTIONS; execution += 1)
    for (let eseq = 1; eseq <= FACTS_EACH; eseq += 1) {
      pub += 1
      insert.run(pub, `x-${String(execution)}`, eseq, `op-${String(pub)}`)
    }
  db.exec('COMMIT')
  const port = {
    execute: (sql: string, params: readonly SqlValue[]) => {
      const statement = db.prepare(sql)
      const rows = statement.all(...(params as SQLInputValue[]))
      return {
        columns: statement.columns().map(column => column.name),
        rows: rows.map(row => Object.values(row) as SqlCell[]),
        changes: 0n,
      }
    },
  }
  return { db, port }
}

/** The read as it was: one statement with `eseq > ? OR eseq = ?`. */
const ONE_OR = `SELECT eseq AS sequence, event, kinds FROM er_fact
  WHERE tenant = ? AND execution = ? AND session = ? AND (eseq > ? OR eseq = ?) ORDER BY eseq LIMIT ?`

describe('reading the facts of one execution past what was read', () => {
  it.each([
    ['nothing focused', null, 5, 1],
    ['the focused one before', 3n, 6, 2],
    ['the focused one among what follows', BigInt(FACTS_EACH - 2), 5, 1],
  ] as const)(
    'takes steps that do not grow with the facts of the other executions of the session, in as few statements as it needs (%s)',
    (_case, focused, facts, statements) => {
      const { db, port } = busySession()
      let steps = 0
      let executed = 0
      const measuring = {
        execute: (sql: string, params: readonly SqlValue[]) => {
          executed += 1
          steps += measureStatement(db, sql, params as SQLInputValue[]).vmSteps
          return port.execute(sql, params)
        },
      }
      const read = boundedReader(measuring, 100_000)
      expect(factsAfter(read, BUSY, { after: BigInt(FACTS_EACH - 5), focused })).toHaveLength(facts)
      expect(executed).toBe(statements)
      expect(steps).toBeLessThanOrEqual(STEPS_A_READ)
    },
  )

  it('reads the events one publication added in steps that do not grow with the events before it, in their order', () => {
    const { db } = busySession()
    const pub = BigInt(8 * FACTS_EACH)
    const add = db.prepare(
      `INSERT INTO er_fact (tenant, session, pub, ord, execution, kind, eseq, op, kinds, event, body)
        VALUES ('t', 's', ?, ?, 'x-7', 'k', ?, NULL, '[]', x'01', x'00')`,
    )
    for (const more of [1, 2, 3]) add.run(pub, more, FACTS_EACH + more)
    const asked = [...BUSY, pub, 201n] as SQLInputValue[]
    const measured = measureStatement(db, PUBLISHED_EVENTS, asked)
    expect(measured.vmSteps).toBeLessThanOrEqual(200)
    const events = db.prepare(PUBLISHED_EVENTS).all(...asked)
    expect(events.map(row => Number(row['eseq']))).toEqual([0, 1, 2, 3].map(at => FACTS_EACH + at))
    const byEvent = PUBLISHED_EVENTS.replace('ORDER BY ord', 'ORDER BY eseq')
    expect(db.prepare(byEvent).all(...asked)).toEqual(events)
    expect(measureStatement(db, byEvent, asked).vmSteps).toBeGreaterThan(FACTS_EACH)
  })

  it('finds which executions one publication gave events in steps that do not grow with the events before it', () => {
    const { db } = busySession()
    const pub = BigInt(8 * FACTS_EACH)
    const add = db.prepare(
      `INSERT INTO er_fact (tenant, session, pub, ord, execution, kind, eseq, op, kinds, event, body)
        VALUES ('t', 's', ?, ?, ?, 'k', ?, NULL, '[]', x'01', x'00')`,
    )
    add.run(pub, 1, 'x-7', FACTS_EACH + 1)
    add.run(pub, 2, 'x-9', FACTS_EACH + 1)
    const asked: SQLInputValue[] = ['t', 's', pub, 9n]
    expect(measureStatement(db, PUBLISHED_TO, asked).vmSteps).toBeLessThanOrEqual(200)
    const found = db.prepare(PUBLISHED_TO).all(...asked)
    expect(found.map(row => row['execution'])).toEqual(['x-7', 'x-9'])
    const bare = PUBLISHED_TO.replace('+execution', 'execution')
    expect(db.prepare(bare).all(...asked)).toEqual(found)
    expect(measureStatement(db, bare, asked).vmSteps).toBeGreaterThan(FACTS_EACH)
  })

  it('walked every fact of the session as one statement with an OR', () => {
    const { db } = busySession()
    const after = BigInt(FACTS_EACH - 5)
    const measured = measureStatement(db, ONE_OR, [...BUSY, after, -1n, 4097n])
    expect(measured.rows).toBe(5)
    expect(measured.vmSteps).toBeGreaterThan(STEPS_A_READ)
  })

  it('answers the same facts as the one statement did, the focused one first when it lies before', () => {
    const { db, port } = busySession()
    const last = BigInt(FACTS_EACH)
    const cases: (readonly [bigint, bigint | null])[] = [
      [0n, null],
      [0n, 1n],
      [last - 5n, null],
      [last - 5n, 3n],
      [last - 5n, last - 5n],
      [last - 5n, last - 2n],
      [last, null],
      [last, 7n],
      [last + 3n, last + 9n],
    ]
    for (const [after, focused] of cases) {
      const before = db
        .prepare(ONE_OR)
        .all(...BUSY, after, focused ?? -1n, 100_001n)
        .map(row => Number(row['sequence']))
      const now = factsAfter(boundedReader(port, 100_000), BUSY, { after, focused }).map(row =>
        Number(row['sequence']),
      )
      expect(now).toEqual(before)
    }
  })
})

describe('dropping the copies an execution keeps of a content now shared', () => {
  it('finds them by the key of the table, in steps that do not grow with the other contents', () => {
    const db = new DatabaseSync(':memory:')
    for (const statement of [...EXECUTION_RECORD_SCHEMA, ...UNSETTLED_SCHEMA, ...BLOCK_SCHEMA])
      db.exec(statement)
    const execution = db.prepare(
      `INSERT INTO er_execution (tenant, execution, session, revision, receipt, emitted_through, settled)
        VALUES ('t', ?, 's', 1, '{}', 0, ?)`,
    )
    const block = db.prepare(
      `INSERT INTO er_block (tenant, execution, digest, media, size, payload) VALUES ('t', ?, ?, 'm', 1, x'00')`,
    )
    db.exec('BEGIN')
    for (let at = 0; at < 200; at += 1) execution.run(`done-${String(at)}`, 1)
    for (const open of ['x-1', 'x-2']) {
      execution.run(open, null)
      for (let at = 0; at < 2_000; at += 1) block.run(open, `d-${String(at)}`)
    }
    db.exec('COMMIT')
    const measured = measureStatement(db, DROP_OWN_COPIES, ['t', 'd-7', 't'])
    expect(measured.vmSteps).toBeLessThanOrEqual(200)
    const left = db.prepare(`SELECT count(*) AS n FROM er_block WHERE digest = 'd-7'`).get()
    expect(left).toEqual({ n: 0 })
    const every = 'DELETE FROM er_block WHERE tenant = ? AND digest = ?'
    expect(measureStatement(db, every, ['t', 'd-8']).vmSteps).toBeGreaterThan(4_000)
  })
})
