import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { StatementTally } from '../src/worker/statements.ts'

function seeded(rows: number): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  db.exec('CREATE TABLE t (a INTEGER PRIMARY KEY, b TEXT NOT NULL); CREATE INDEX t_b ON t (b)')
  const insert = db.prepare('INSERT INTO t (b) VALUES (?)')
  for (let at = 0; at < rows; at += 1) insert.run(`x${String(at)}`)
  return db
}

const counts = (rows: unknown[]) => ({ rows: rows.length, changes: 0 })

function once(db: DatabaseSync, tally: StatementTally, sql: string, value: string) {
  const statement = db.prepare(sql)
  return tally.measure(db, 'owner', sql, statement, () => statement.all(value), counts)
}

describe('the statement tally of a worker', () => {
  it('counts a lookup by an index without a full scan, and a lookup no index covers with one', () => {
    const db = seeded(1000)
    const tally = new StatementTally()
    const indexed = 'SELECT a FROM t WHERE b = ?'
    const scanned = 'SELECT a FROM t WHERE substr(b, 1, 2) = ?'
    expect(once(db, tally, indexed, 'x5')).toHaveLength(1)
    expect(once(db, tally, scanned, 'x5')).toHaveLength(111)
    const [byIndex, byScan] = tally.drain()
    expect(byIndex).toMatchObject({ sql: indexed, executed: 1, rows: 1, fullscanSteps: 0 })
    expect(byIndex?.plan?.join(' ')).toMatch(/SEARCH t USING (COVERING )?INDEX t_b/)
    expect(byScan).toMatchObject({ sql: scanned, executed: 1, rows: 111 })
    expect(byScan?.fullscanSteps).toBeGreaterThanOrEqual(999)
    expect(byScan?.plan).toEqual(['SCAN t'])
    expect(byScan?.vmSteps ?? 0).toBeGreaterThan(100 * (byIndex?.vmSteps ?? 0))
  })

  it('asks for the plan only the first time it sees a text, sums the rest, and hands out each delta once', () => {
    const db = seeded(10)
    const tally = new StatementTally()
    const sql = 'SELECT a FROM t WHERE b = ?'
    once(db, tally, sql, 'x1')
    once(db, tally, sql, 'x2')
    const [first, ...none] = tally.drain()
    expect(none).toEqual([])
    expect(first).toMatchObject({ owner: 'owner', executed: 2, rows: 2 })
    expect(first?.plan?.length).toBeGreaterThan(0)
    expect(tally.drain()).toEqual([])
    once(db, tally, sql, 'x3')
    expect(tally.drain()).toMatchObject([{ executed: 1, plan: null }])
  })

  it('counts the steps of each execution only, not what the statement ran before it was measured', () => {
    const db = seeded(200)
    const tally = new StatementTally()
    const sql = 'SELECT a FROM t WHERE substr(b, 1, 1) = ?'
    const statement = db.prepare(sql)
    statement.all('x')
    statement.all('x')
    tally.measure(db, 'owner', sql, statement, () => statement.all('x'), counts)
    const [only] = tally.drain()
    expect(only?.fullscanSteps).toBeGreaterThanOrEqual(199)
    expect(only?.fullscanSteps).toBeLessThan(2 * 200)
  })

  it('writes down that a text has no plan instead of failing the statement', () => {
    const db = seeded(1)
    const tally = new StatementTally()
    const statement = db.prepare('SELECT a FROM t')
    tally.measure(db, 'owner', 'SELECT a FROM nowhere', statement, () => statement.all(), counts)
    expect(tally.drain()).toMatchObject([{ plan: [expect.stringMatching(/^no plan: /)] }])
  })
})
