import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { QUOTA_MIGRATION, QUOTA_STATEMENTS, QUOTA_TABLES } from './quota-tables.ts'

// The tenant's share split across execution slots and the numbered ask and give messages each side
// applied; a second migration so databases that already ran `001-model-records` gain the tables.
export const quotaMigration: MigrationModule = {
  owner: QUOTA_MIGRATION.owner,
  id: QUOTA_MIGRATION.id,
  up(port) {
    for (const statement of QUOTA_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    const found = port.execute(
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN (${QUOTA_TABLES.map(() => '?').join(', ')})`,
      QUOTA_TABLES,
    )
    return found.rows.length === QUOTA_TABLES.length
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'missing quota tables' }
  },
}
export default quotaMigration
