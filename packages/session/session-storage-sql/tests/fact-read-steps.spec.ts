import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { measureStatement } from '@omne-harness/sqlite-provider/testing'
import type { SqlCell, SqlValue } from '@omne-harness/sql-contract/worker'
import { describe, expect, it } from 'vitest'
import { FACT_BLOB_SCHEMA } from '../src/worker/execution-record-schema.ts'
import { factsAfter } from '../src/worker/history-index.ts'
import { boundedReader } from '../src/worker/history-rows.ts'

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
