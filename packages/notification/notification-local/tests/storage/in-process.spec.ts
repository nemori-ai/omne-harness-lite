import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import { scopeConformanceCases, storeConformanceCases } from '@omne-harness/notification/testing'
import migration from '../../src/storage/migration.ts'
import closedScopes from '../../src/storage/migration-closed-scopes.ts'
import filters from '../../src/storage/migration-filters.ts'
import members from '../../src/storage/migration-members.ts'
import pulls from '../../src/storage/migration-pulls.ts'
import strategies from '../../src/storage/migration-strategies.ts'
import {
  ALL_TABLES,
  CLOSED_SCOPES_TABLE,
  SUBSCRIPTIONS_TABLE,
  TABLES,
} from '../../src/storage/schema.ts'
import { createInProcessStore } from './in-process.ts'

describe('the SQL scripts and reads conform to the repository contract, in the test process', () => {
  it.each(storeConformanceCases)('$name', async conformance => {
    await expect(conformance.run(async () => createInProcessStore())).resolves.toBeUndefined()
  })
  for (const conformance of scopeConformanceCases)
    it(conformance.name, async () => {
      await expect(conformance.run(async () => createInProcessStore())).resolves.toBeUndefined()
    })
})

describe('the migration', () => {
  const port = (db: DatabaseSync) => ({
    execute(sql: string) {
      db.exec(sql)
      return { columns: [], rows: [], changes: 0n, lastInsertRowid: null }
    },
  })

  it('creates every table it declares and verifies them', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(port(db))
    expect(migration.verify(port(db))).toEqual({ kind: 'verified' })
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(row => (row as { name: string }).name)
    expect(names).toEqual([...TABLES].sort())
  })

  it('adds the table of pull states to a database the first three left, and verifies it', () => {
    const db = new DatabaseSync(':memory:')
    for (const each of [migration, members, strategies]) each.up(port(db))
    pulls.up(port(db))
    expect(pulls.verify(port(db))).toEqual({ kind: 'verified' })
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(row => (row as { name: string }).name)
    const later = [SUBSCRIPTIONS_TABLE, CLOSED_SCOPES_TABLE]
    expect(names).toEqual(ALL_TABLES.filter(name => !later.includes(name)).sort())
    db.exec('DROP TABLE nt_pulls')
    expect(() => pulls.verify(port(db))).toThrow(/nt_pulls/)
  })

  it('adds the table of subscriptions keyed by their filter after the first four, and verifies it', () => {
    const db = new DatabaseSync(':memory:')
    for (const each of [migration, members, strategies, pulls]) each.up(port(db))
    filters.up(port(db))
    expect(filters.verify(port(db))).toEqual({ kind: 'verified' })
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(row => (row as { name: string }).name)
    expect(names).toEqual(ALL_TABLES.filter(name => name !== CLOSED_SCOPES_TABLE).sort())
    db.exec(`DROP TABLE ${SUBSCRIPTIONS_TABLE}`)
    expect(() => filters.verify(port(db))).toThrow(new RegExp(SUBSCRIPTIONS_TABLE))
  })

  it('adds the table of closed scopes after the first five, and verifies it', () => {
    const db = new DatabaseSync(':memory:')
    for (const each of [migration, members, strategies, pulls, filters]) each.up(port(db))
    closedScopes.up(port(db))
    expect(closedScopes.verify(port(db))).toEqual({ kind: 'verified' })
    const names = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all()
      .map(row => (row as { name: string }).name)
    expect(names).toEqual([...ALL_TABLES].sort())
    db.exec(`DROP TABLE ${CLOSED_SCOPES_TABLE}`)
    expect(() => closedScopes.verify(port(db))).toThrow(new RegExp(CLOSED_SCOPES_TABLE))
  })

  it('does not verify a database that lacks a table', () => {
    const db = new DatabaseSync(':memory:')
    migration.up(port(db))
    db.exec('DROP TABLE nt_units')
    expect(() => migration.verify(port(db))).toThrow(/nt_units/)
  })
})
