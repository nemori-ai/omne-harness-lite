import { DatabaseSync, type SQLInputValue } from 'node:sqlite'
import { measureStatement } from '@omne-harness/sqlite-provider/testing'
import { describe, expect, it } from 'vitest'
import { pageQuery } from '../src/worker/read-history.ts'
import { SCHEMA_STATEMENTS, SESSION_LIST_STATEMENTS } from '../src/worker/schema.ts'

const ENTRIES = 20_000
const STEPS_A_PAGE = 20_000
const KINDS = ['message.user', 'run.started']
const BIND = ['t', 's']

function longSession(): DatabaseSync {
  const db = new DatabaseSync(':memory:')
  for (const statement of [...SCHEMA_STATEMENTS, ...SESSION_LIST_STATEMENTS]) db.exec(statement)
  const insert = db.prepare(
    `INSERT INTO sl_entry (tenant, session, position, revision, kind, entry, bytes)
      VALUES ('t', 's', ?, ?, ?, x'00', 1)`,
  )
  const time = db.prepare(
    `INSERT INTO sl_commit_time (tenant, session, commit_seq, at) VALUES ('t', 's', ?, ?)`,
  )
  db.exec('BEGIN')
  for (let position = 1; position <= ENTRIES; position += 1) {
    insert.run(position, position, position % 3 === 0 ? 'message.user' : 'history.annotated')
    time.run(position, `t${String(position)}`)
  }
  db.exec('COMMIT')
  return db
}

/** The page read as it was: two upper bounds on position. */
const twoBounds = (edge: bigint, kinds: readonly string[]) => ({
  sql: `SELECT position, entry, bytes FROM sl_entry
    WHERE tenant = ? AND session = ? AND position < ? AND position <= ?
      ${kinds.length > 0 ? `AND kind IN (${kinds.map(() => '?').join(', ')})` : ''}
    ORDER BY position DESC LIMIT ?`,
  params: [...BIND, edge, BigInt(ENTRIES), ...kinds, 201n],
})

const backward = (edge: bigint, kinds: readonly string[], above = 0n) =>
  pageQuery({ bind: BIND, forward: false, edge, upper: BigInt(ENTRIES), above, kinds })

const positions = (
  db: DatabaseSync,
  query: Readonly<{ sql: string; params: readonly unknown[] }>,
) =>
  db
    .prepare(query.sql)
    .all(...(query.params as SQLInputValue[]))
    .map(row => Number(row['position']))

describe('reading a page of a long history backward, only some kinds', () => {
  it.each([
    ['near the start', 1_000n],
    ['in the middle', 10_000n],
    ['at the end', BigInt(ENTRIES + 1)],
  ])('takes steps that do not grow with what lies after the page (%s)', (_where, edge) => {
    const db = longSession()
    const query = backward(edge, KINDS)
    const measured = measureStatement(db, query.sql, query.params as SQLInputValue[])
    expect(measured.rows).toBeGreaterThan(0)
    expect(measured.vmSteps).toBeLessThanOrEqual(STEPS_A_PAGE)
  })

  it('takes no more steps for kinds the history hardly holds, backward or forward', () => {
    const db = longSession()
    db.exec(`UPDATE sl_entry SET kind = 'run.terminal' WHERE position = 7`)
    const rare = ['run.terminal', 'session.archived']
    const within = { edge: 0n, upper: BigInt(ENTRIES), above: 0n }
    const forward = { bind: BIND, forward: true, ...within, kinds: rare }
    for (const query of [backward(BigInt(ENTRIES + 1), rare), pageQuery(forward)]) {
      const measured = measureStatement(db, query.sql, query.params as SQLInputValue[])
      expect(measured.rows).toBe(1)
      expect(measured.vmSteps).toBeLessThanOrEqual(1_000)
    }
    const later = backward(BigInt(ENTRIES + 1), rare, 7n)
    const none = measureStatement(db, later.sql, later.params as SQLInputValue[])
    expect(none.rows).toBe(0)
    expect(none.vmSteps).toBeLessThanOrEqual(1_000)
    const walked = twoBounds(BigInt(ENTRIES + 1), rare)
    const before = measureStatement(db, walked.sql, walked.params as SQLInputValue[])
    expect(before.vmSteps).toBeGreaterThan(ENTRIES)
  })

  it('took steps over every entry after the page when it had two upper bounds', () => {
    const db = longSession()
    const before = twoBounds(1_000n, KINDS)
    const measured = measureStatement(db, before.sql, before.params as SQLInputValue[])
    expect(measured.vmSteps).toBeGreaterThan(STEPS_A_PAGE)
  })

  it('answers the same rows as the two upper bounds did, for any edge, with kinds or without', () => {
    const db = longSession()
    for (const edge of [
      0n,
      1n,
      2n,
      3n,
      599n,
      1_000n,
      10_000n,
      BigInt(ENTRIES),
      BigInt(ENTRIES + 1),
    ])
      for (const kinds of [KINDS, [], ['absent']])
        expect(positions(db, backward(edge, kinds))).toEqual(positions(db, twoBounds(edge, kinds)))
  })
})
