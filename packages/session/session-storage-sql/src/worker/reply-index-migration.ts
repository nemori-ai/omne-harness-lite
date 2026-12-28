import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { REPLY_INDEX_MIGRATION, REPLY_INDEX_STATEMENTS } from './schema.ts'
import { rowsOf } from './support.ts'

const migration: MigrationModule = {
  ...REPLY_INDEX_MIGRATION,
  up(port) {
    for (const statement of REPLY_INDEX_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    const found = rowsOf(
      port,
      "SELECT name FROM sqlite_schema WHERE type = 'index' AND name = 'sl_model_view_reply_idx' LIMIT 1",
      [],
    )
    return found.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'the replies of the model view have no index' }
  },
}
export default migration
