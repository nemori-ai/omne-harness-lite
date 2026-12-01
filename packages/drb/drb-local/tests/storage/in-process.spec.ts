import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { storeConformance } from '@omne-harness/drb/testing'
import { listStatement } from '../../src/storage/facts.ts'
import migration from '../../src/storage/migration.ts'
import { TABLES } from '../../src/storage/schema.ts'
import { createInProcessStore, portOf } from './in-process.ts'

describe('the SQL scripts and reads conform to the repository contract, in the test process', () => {
  it.each(storeConformance)('$name', async conformance => {
    await expect(conformance.run(async () => createInProcessStore())).resolves.toBeUndefined()
  })
})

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
    const { sql, params } = listStatement({ state: 'open', text: 'spring campaign', limit: 10 })
    const plan = db
      .prepare(`EXPLAIN QUERY PLAN ${sql}`)
      .all(...(params as never[]))
      .map(row => (row as { detail: string }).detail)
      .join('\n')
    expect(plan).toMatch(/USING INDEX drb_drbs_state/)
  })
})
