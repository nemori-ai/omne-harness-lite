import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import {
  PENDING_CONTENT_INDEX,
  PENDING_CONTENT_MIGRATION,
  PENDING_CONTENT_SCHEMA,
} from './execution-record-schema.ts'

const migration: MigrationModule = {
  owner: PENDING_CONTENT_MIGRATION.owner,
  id: PENDING_CONTENT_MIGRATION.id,
  up(port) {
    for (const statement of PENDING_CONTENT_SCHEMA) port.execute(statement, [])
  },
  verify(port) {
    const found = port.execute(
      `SELECT name FROM sqlite_schema WHERE type = 'index' AND name = ? LIMIT 1`,
      [PENDING_CONTENT_INDEX],
    )
    return found.rows.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: `missing: ${PENDING_CONTENT_INDEX}` }
  },
}
export default migration
