import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { STRATEGIES_TABLE, STRATEGY_MIGRATION } from './schema.ts'

/** Each recipient's attention strategy record, at most one. A migration that ran is never edited: this is a third one. */
export default {
  ...STRATEGY_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${STRATEGIES_TABLE} (recipient TEXT PRIMARY KEY, record TEXT NOT NULL)`,
      [],
    )
  },
  verify(port) {
    port.execute(`SELECT * FROM ${STRATEGIES_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
