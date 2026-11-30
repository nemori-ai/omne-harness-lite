import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { FOCUS_TABLE, STRATEGIES_TABLE, STRATEGY_MIGRATION } from './schema.ts'

/** Each recipient's attention strategy record, at most one, and whether its focus is on. A migration that ran is never edited: this is a third one. */
export default {
  ...STRATEGY_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${STRATEGIES_TABLE} (recipient TEXT PRIMARY KEY, record TEXT NOT NULL)`,
      [],
    )
    port.execute(`CREATE TABLE ${FOCUS_TABLE} (recipient TEXT PRIMARY KEY)`, [])
  },
  verify(port) {
    port.execute(`SELECT * FROM ${STRATEGIES_TABLE} LIMIT 0`, [])
    port.execute(`SELECT * FROM ${FOCUS_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
