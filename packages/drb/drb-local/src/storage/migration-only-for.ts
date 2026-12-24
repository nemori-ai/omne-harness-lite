import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { KEPT_TABLE, ONLY_FOR_MIGRATION } from './schema.ts'

const STATEMENTS = [
  'ALTER TABLE drb_drbs ADD COLUMN only_for TEXT',
  'CREATE TABLE drb_kept (consumer TEXT NOT NULL, place TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(consumer, place))',
  'CREATE INDEX drb_drbs_only_for ON drb_drbs(state, only_for) WHERE only_for IS NOT NULL',
]

export default {
  ...ONLY_FOR_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    port.execute(`SELECT * FROM ${KEPT_TABLE} LIMIT 0`, [])
    const found = port.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'drb_drbs_only_for'",
      [],
    ).rows
    return found.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'drb_drbs_only_for is missing' }
  },
} satisfies MigrationModule
