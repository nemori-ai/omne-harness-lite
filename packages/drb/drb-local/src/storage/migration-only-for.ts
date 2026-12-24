import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { ONLY_FOR_MIGRATION } from './schema.ts'

const STATEMENTS = [
  'ALTER TABLE drb_drbs ADD COLUMN only_for TEXT',
  'CREATE INDEX drb_drbs_only_for ON drb_drbs(state, only_for) WHERE only_for IS NOT NULL',
]

export default {
  ...ONLY_FOR_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    const found = port.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'drb_drbs_only_for'",
      [],
    ).rows
    return found.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'drb_drbs_only_for is missing' }
  },
} satisfies MigrationModule
