import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DIRECTORY_SEQ_MIGRATION, DIRECTORY_SEQ_STATEMENTS } from './schema.ts'
import { rowsOf } from './support.ts'

const migration: MigrationModule = {
  ...DIRECTORY_SEQ_MIGRATION,
  up(port) {
    for (const statement of DIRECTORY_SEQ_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    // A read of the column itself: the migration port allows the tables this owner owns, not pragmas.
    rowsOf(port, 'SELECT seq FROM sl_directory_cache LIMIT 1', [])
    return { kind: 'verified' }
  },
}
export default migration
