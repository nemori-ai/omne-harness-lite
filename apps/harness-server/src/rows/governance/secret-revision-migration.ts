import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { SECRET_REVISION_MIGRATION, SECRET_REVISION_TABLE } from './secret-revision.ts'

export default {
  ...SECRET_REVISION_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${SECRET_REVISION_TABLE} (scope_key TEXT PRIMARY KEY, revision INTEGER NOT NULL) STRICT`,
      [],
    )
  },
  verify(port) {
    const count = port.execute(
      `SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = '${SECRET_REVISION_TABLE}' LIMIT 1`,
      [],
    ).rows[0]?.[0]
    return count === 1n
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'secret_revision_table_missing' }
  },
} satisfies MigrationModule
