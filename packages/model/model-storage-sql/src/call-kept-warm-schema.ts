// Whether a call keeps its material only because its caller wants it warm, written with the row as
// `pending` is: the custody it is read from is packed, and the share counts calls without it.
import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'
import { TABLES, type Table } from './schema.ts'

export const CALL_KEPT_WARM_MIGRATION = Object.freeze({
  owner: 'model',
  id: '006-call-kept-warm',
})

/** The call table as this release writes and reads it. */
export const CALL_WRITTEN: Table = {
  ...TABLES.call,
  columns: [...TABLES.call.columns, { name: 'kept_warm', kind: 'int', nullable: false }],
}

function verify(port: MigrationPort): ReturnType<MigrationModule['verify']> {
  const found = port.execute(
    `SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = '${TABLES.call.name}' AND instr(sql, 'kept_warm INTEGER') > 0 LIMIT 1`,
    [],
  )
  return found.rows.length === 1
    ? { kind: 'verified' }
    : { kind: 'failed', diagnostic: `missing column: ${TABLES.call.name}.kept_warm` }
}

export const callKeptWarmMigration: MigrationModule = {
  owner: CALL_KEPT_WARM_MIGRATION.owner,
  id: CALL_KEPT_WARM_MIGRATION.id,
  up(port) {
    port.execute(
      `ALTER TABLE ${TABLES.call.name} ADD COLUMN kept_warm INTEGER NOT NULL DEFAULT 0`,
      [],
    )
  },
  verify,
}
export default callKeptWarmMigration
