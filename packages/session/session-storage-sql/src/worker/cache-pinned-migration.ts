import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { CACHE_PINNED_MIGRATION, CACHE_PINNED_STATEMENTS } from './schema.ts'
import { rowsOf } from './support.ts'

const migration: MigrationModule = {
  ...CACHE_PINNED_MIGRATION,
  up(port) {
    for (const statement of CACHE_PINNED_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    rowsOf(port, 'SELECT pinned_at FROM sl_directory_cache LIMIT 1', [])
    return { kind: 'verified' }
  },
}
export default migration
