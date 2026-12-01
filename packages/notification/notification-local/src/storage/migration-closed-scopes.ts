import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { CLOSED_MIGRATION, CLOSED_SCOPES_TABLE } from './schema.ts'

/** The scopes a source closed: a write on one of them finds it here. A migration that ran is never edited: this is a sixth one. */
export default {
  ...CLOSED_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${CLOSED_SCOPES_TABLE} (source TEXT NOT NULL, scope TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(source, scope))`,
      [],
    )
  },
  verify(port) {
    port.execute(`SELECT source, scope, record FROM ${CLOSED_SCOPES_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
