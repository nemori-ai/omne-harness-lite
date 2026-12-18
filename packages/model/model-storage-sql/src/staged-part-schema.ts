import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import type { Table } from './schema.ts'

export const STAGED_PART_MIGRATION = Object.freeze({ owner: 'model', id: '007-staged-reply-parts' })

export const STAGED_PART: Table = {
  name: 'md_part_staged',
  columns: [
    { name: 'tenant', kind: 'text', nullable: false },
    { name: 'call', kind: 'text', nullable: false },
    { name: 'seq', kind: 'int', nullable: false },
    { name: 'block', kind: 'int', nullable: false },
    { name: 'part', kind: 'int', nullable: false },
    { name: 'payload', kind: 'json', nullable: false },
  ],
  primaryKey: ['tenant', 'call', 'seq', 'block', 'part'],
  constraints: [],
  indexes: [],
}

const CREATE =
  'CREATE TABLE md_part_staged (tenant TEXT NOT NULL, call TEXT NOT NULL, seq INTEGER NOT NULL, block INTEGER NOT NULL, part INTEGER NOT NULL, payload BLOB NOT NULL, PRIMARY KEY (tenant, call, seq, block, part)) STRICT'

export const stagedPartMigration: MigrationModule = {
  owner: STAGED_PART_MIGRATION.owner,
  id: STAGED_PART_MIGRATION.id,
  up(port) {
    port.execute(CREATE, [])
  },
  verify(port) {
    const found = port.execute(
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'md_part_staged' LIMIT 1`,
      [],
    )
    return found.rows.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'missing: md_part_staged' }
  },
}
export default stagedPartMigration
