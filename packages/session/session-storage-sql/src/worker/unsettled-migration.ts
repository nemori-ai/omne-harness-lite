import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import {
  UNSETTLED_INDEX,
  UNSETTLED_MIGRATION,
  UNSETTLED_SCHEMA,
} from './execution-record-schema.ts'

const migration: MigrationModule = {
  owner: UNSETTLED_MIGRATION.owner,
  id: UNSETTLED_MIGRATION.id,
  up(port) {
    for (const statement of UNSETTLED_SCHEMA) port.execute(statement, [])
  },
  verify(port) {
    const found = port.execute(
      `SELECT name FROM sqlite_schema WHERE type = 'index' AND name = ? LIMIT 1`,
      [UNSETTLED_INDEX],
    )
    return found.rows.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: `missing: ${UNSETTLED_INDEX}` }
  },
}
export default migration
