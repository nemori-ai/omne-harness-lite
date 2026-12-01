import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { measureStatement } from '@omne-harness/sqlite-provider/testing'
import { describe, expect, it } from 'vitest'
import { CALL_LEFT_STATEMENTS } from '../src/worker/call-left.ts'
import callLeftPositionMigration from '../src/worker/call-left-position-migration.ts'

const CALLS = 3000
const STEPS_A_LOOKUP = 200

const LOOKUP = (table: string) =>
  `EXPLAIN QUERY PLAN SELECT consumption FROM ${table}
    WHERE tenant = ? AND session = ? AND producer = ? AND position <= ? LIMIT 1`

function database() {
  const db = new DatabaseSync(':memory:')
  for (const statement of CALL_LEFT_STATEMENTS) db.exec(statement)
  const port = {
    execute: (sql: string, params: readonly unknown[]) => ({
      rows: db
        .prepare(sql)
        .all(...(params as SQLInputValue[]))
        .map(row => Object.values(row)),
    }),
  }
  return { db, port }
}

const plan = (db: DatabaseSync, table: string): string =>
  db
    .prepare(LOOKUP(table))
    .all('t', 's', 'p', 1n)
    .map(row => String(row['detail']))
    .join(' | ')

describe('naming a call that left by its producer', () => {
  it.each(['sl_call_left', 'sl_call_late'])(
    'reads the index of the producer and the position in %s, not every call of the session',
    table => {
      const { db, port } = database()
      expect(plan(db, table)).toContain('USING PRIMARY KEY (tenant=? AND session=?)')
      callLeftPositionMigration.up(port as never)
      expect(plan(db, table)).toContain(
        `USING COVERING INDEX ${table}_producer_idx (tenant=? AND session=? AND producer=? AND position<?)`,
      )
      expect(callLeftPositionMigration.verify(port as never)).toEqual({ kind: 'verified' })
    },
  )

  it.each(['sl_call_left', 'sl_call_late'])(
    'finds the call of one producer in a long session in a few steps, not by stepping over the calls of the session (%s)',
    table => {
      const { db, port } = database()
      const late = table === 'sl_call_late'
      const insert = db.prepare(
        late
          ? `INSERT INTO ${table} (tenant, session, consumption, slot, producer, position, ordinal, body)
              VALUES ('t', 's', ?, 'x', ?, ?, 0, x'00')`
          : `INSERT INTO ${table} (tenant, session, consumption, producer, position, body)
              VALUES ('t', 's', ?, ?, ?, x'00')`,
      )
      for (let at = 0; at < CALLS; at += 1) insert.run(`c-${String(at)}`, `p-${String(at)}`, at)
      const lookup = `SELECT consumption FROM ${table}
        WHERE tenant = ? AND session = ? AND producer = ? AND position <= ? LIMIT 1`
      const params = ['t', 's', `p-${String(CALLS / 2)}`, BigInt(CALLS)]
      const before = measureStatement(db, lookup, params)
      callLeftPositionMigration.up(port as never)
      const after = measureStatement(db, lookup, params)
      expect([before.rows, after.rows]).toEqual([1, 1])
      expect(before.vmSteps).toBeGreaterThan(STEPS_A_LOOKUP)
      expect(after.vmSteps).toBeLessThanOrEqual(STEPS_A_LOOKUP)
    },
  )

  it('is not verified before the migration', () => {
    const { port } = database()
    expect(callLeftPositionMigration.verify(port as never)).toEqual({
      kind: 'failed',
      diagnostic: 'the producer indices of the calls that left lack the position',
    })
  })
})
