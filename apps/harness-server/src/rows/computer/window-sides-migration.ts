import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { SIDE_TABLE, WINDOW_SIDES_MIGRATION } from './window-account-material.ts'

export default {
  ...WINDOW_SIDES_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${SIDE_TABLE} (window TEXT PRIMARY KEY, side TEXT NOT NULL) STRICT`,
      [],
    )
  },
  verify(port) {
    const count = port.execute(
      `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = '${SIDE_TABLE}' LIMIT 1`,
      [],
    ).rows[0]?.[0]
    return count === 1n
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'computer_sides_table_missing' }
  },
} satisfies MigrationModule
