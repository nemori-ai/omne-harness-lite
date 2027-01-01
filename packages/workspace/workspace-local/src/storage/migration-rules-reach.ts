import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { RULES_REACH_MIGRATION } from './schema.ts'

/** Whether a tenant has the rules of a workspace hold for all it has done; nobody had said so before. A seventh migration. */
export default {
  ...RULES_REACH_MIGRATION,
  up(port) {
    port.execute(
      'ALTER TABLE ws_relations ADD COLUMN rules_everywhere INTEGER NOT NULL DEFAULT 0',
      [],
    )
  },
  verify(port) {
    port.execute('SELECT rules_everywhere FROM ws_relations LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
