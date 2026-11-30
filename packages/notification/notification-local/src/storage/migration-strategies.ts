import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import {
  CEILINGS_TABLE,
  FAILURES_TABLE,
  FOCUS_TABLE,
  STRATEGIES_TABLE,
  STRATEGY_MIGRATION,
} from './schema.ts'

/** Each recipient's attention strategy record, at most one, and whether its focus is on, an agent's wake ceiling, and the failure of its kind. A migration that ran is never edited: this is a third one. */
export default {
  ...STRATEGY_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${STRATEGIES_TABLE} (recipient TEXT PRIMARY KEY, record TEXT NOT NULL)`,
      [],
    )
    port.execute(`CREATE TABLE ${FOCUS_TABLE} (recipient TEXT PRIMARY KEY)`, [])
    port.execute(
      `CREATE TABLE ${CEILINGS_TABLE} (recipient TEXT PRIMARY KEY, ceiling TEXT NOT NULL)`,
      [],
    )
    port.execute(
      `CREATE TABLE ${FAILURES_TABLE} (recipient TEXT PRIMARY KEY, record TEXT NOT NULL)`,
      [],
    )
  },
  verify(port) {
    port.execute(`SELECT * FROM ${STRATEGIES_TABLE} LIMIT 0`, [])
    port.execute(`SELECT * FROM ${FOCUS_TABLE} LIMIT 0`, [])
    port.execute(`SELECT * FROM ${CEILINGS_TABLE} LIMIT 0`, [])
    port.execute(`SELECT * FROM ${FAILURES_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
