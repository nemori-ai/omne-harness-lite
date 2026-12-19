import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DIRECTORY_NAMED_MIGRATION, DIRECTORY_NAMED_STATEMENTS } from './schema.ts'
import { rowsOf } from './support.ts'

const migration: MigrationModule = {
  ...DIRECTORY_NAMED_MIGRATION,
  up(port) {
    for (const statement of DIRECTORY_NAMED_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    rowsOf(port, 'SELECT named_title FROM sl_directory_cache LIMIT 1', [])
    return { kind: 'verified' }
  },
}
export default migration
