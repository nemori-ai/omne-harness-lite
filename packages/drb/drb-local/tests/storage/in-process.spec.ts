import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { storeConformance } from '@omne-harness/drb/testing'
import { listStatement, ONLY_FOR, unnamedStatement } from '../../src/storage/facts.ts'
import migration from '../../src/storage/migration.ts'
import onlyFor from '../../src/storage/migration-only-for.ts'
import { TABLES } from '../../src/storage/schema.ts'
import { createInProcessStore, portOf } from './in-process.ts'

describe('the SQL scripts and reads conform to the repository contract, in the test process', () => {
  it.each(storeConformance)('$name', async conformance => {
    await expect(conformance.run(async () => createInProcessStore())).resolves.toBeUndefined()
  })
})

const planOf = (db: DatabaseSync, { sql, params }: ReturnType<typeof listStatement>) =>
  db
    .prepare(`EXPLAIN QUERY PLAN ${sql}`)
    .all(...(params as never[]))
    .map(row => (row as { detail: string }).detail)
    .join('\n')

describe('the migration', () => {
  it('creates every table it declares and verifies them', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    expect(migration.verify(portOf(db))).toEqual({ kind: 'verified' })
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(row => (row as { name: string }).name)
    expect(names).toEqual([...TABLES].sort())
  })

  it('does not verify a database that lacks a table', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    db.exec('DROP TABLE drb_outbox')
    expect(() => migration.verify(portOf(db))).toThrow(/drb_outbox/)
  })

  it('lists the DRBs of a state by the index on state and time, not by a scan of the table', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    onlyFor.up(portOf(db))
    const query = { state: 'open', text: 'spring campaign', limit: 10 } as const
    expect(planOf(db, listStatement(query))).toMatch(/USING INDEX drb_drbs_state/)
    const all = listStatement({ ...query, unnamed: true })
    expect(planOf(db, all)).toMatch(/USING INDEX drb_drbs_state/)
  })

  it('finds the DRBs only for one consumer, and counts all of those, by their own index', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    onlyFor.up(portOf(db))
    expect(onlyFor.verify(portOf(db))).toEqual({ kind: 'verified' })
    const one = { sql: ONLY_FOR, params: ['session-1'] }
    expect(planOf(db, one)).toMatch(/USING INDEX drb_drbs_only_for \(state=\? AND only_for=\?\)/)
    const count = unnamedStatement({ state: 'open', text: 'spring', limit: 10 })
    expect(planOf(db, count)).toMatch(/USING INDEX drb_drbs_only_for/)
    db.exec('DROP INDEX drb_drbs_only_for')
    expect(onlyFor.verify(portOf(db))).toMatchObject({ kind: 'failed' })
  })

  it('adds the column to DRBs that were stored before it, which stay as they were', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(portOf(db))
    db.exec(
      "INSERT INTO drb_drbs (id, state, updated_at, hay, record) VALUES ('a', 'open', '', '', '{}')",
    )
    onlyFor.up(portOf(db))
    expect(db.prepare('SELECT id, only_for FROM drb_drbs').all()).toEqual([
      { id: 'a', only_for: null },
    ])
  })
})
