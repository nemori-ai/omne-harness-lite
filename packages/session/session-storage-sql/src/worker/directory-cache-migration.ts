import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import {
  DIRECTORY_CACHE_MIGRATION,
  DIRECTORY_CACHE_STATEMENTS,
  DIRECTORY_CACHE_TABLES,
} from './schema.ts'
import { rowsOf, text } from './support.ts'

const migration: MigrationModule = {
  ...DIRECTORY_CACHE_MIGRATION,
  up(port) {
    for (const statement of DIRECTORY_CACHE_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    const found = rowsOf(
      port,
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name = 'sl_directory_cache' LIMIT 1`,
    )
    const names = new Set(found.map(row => text(row['name'])))
    const missing = DIRECTORY_CACHE_TABLES.filter(name => !names.has(name))
    return missing.length === 0
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: `missing tables: ${missing.join(',')}` }
  },
}
export default migration
