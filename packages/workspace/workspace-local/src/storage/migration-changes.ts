import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { CHANGE_HEADS_TABLE, CHANGES_MIGRATION, CHANGES_TABLE } from './schema.ts'

/** The changes made to the files of each instance, and how far the positions of each have come. A fourth migration. */
export default {
  ...CHANGES_MIGRATION,
  up(port) {
    for (const statement of [
      `CREATE TABLE ${CHANGES_TABLE} (instance TEXT NOT NULL, position INTEGER NOT NULL, tenant TEXT NOT NULL, id TEXT NOT NULL, at_ms INTEGER NOT NULL, expires_ms INTEGER NOT NULL, reference TEXT NOT NULL, name TEXT NOT NULL, files TEXT NOT NULL, overwritten TEXT, leftover TEXT, PRIMARY KEY(instance, position))`,
      `CREATE UNIQUE INDEX ws_file_changes_id ON ${CHANGES_TABLE}(tenant, id)`,
      `CREATE INDEX ws_file_changes_expiry ON ${CHANGES_TABLE}(expires_ms)`,
      `CREATE TABLE ${CHANGE_HEADS_TABLE} (instance TEXT PRIMARY KEY, latest INTEGER NOT NULL, forgotten INTEGER NOT NULL)`,
    ])
      port.execute(statement, [])
  },
  verify(port) {
    for (const table of [CHANGES_TABLE, CHANGE_HEADS_TABLE])
      port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
