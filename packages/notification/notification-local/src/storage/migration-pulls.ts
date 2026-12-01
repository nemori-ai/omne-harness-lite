import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { PULLS_TABLE, PULL_MIGRATION } from './schema.ts'

/** The pull state of each source of the tenant that pulls. A migration that ran is never edited: this is a fourth one. */
export default {
  ...PULL_MIGRATION,
  up(port) {
    port.execute(`CREATE TABLE ${PULLS_TABLE} (source TEXT PRIMARY KEY, record TEXT NOT NULL)`, [])
  },
  verify(port) {
    port.execute(`SELECT * FROM ${PULLS_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
