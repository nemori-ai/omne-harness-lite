import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { SESSION_DIRECTORY_MIGRATION } from '../session-projection.ts'
import { rowsOf, text } from './support.ts'

// The session owner's published migrations make the list, the archive, the pending index and the
// scope index wherever they run; this owner requires them, then adds what its view has beyond them.
const DIRECTORY_STATEMENTS: readonly string[] = [
  'ALTER TABLE sl_session_list ADD COLUMN seq INTEGER NOT NULL DEFAULT 0',
  `CREATE TABLE sl_execution_session (
    tenant TEXT NOT NULL, execution TEXT NOT NULL, session TEXT NOT NULL,
    run TEXT NOT NULL, position INTEGER NOT NULL,
    PRIMARY KEY (tenant, execution)) STRICT`,
  'CREATE INDEX sl_execution_session_idx ON sl_execution_session (tenant, session)',
]

export const DIRECTORY_TABLES: readonly string[] = [
  'sl_session_list',
  'sl_session_archive',
  'sl_pending_idx',
  'sl_scope_idx',
  'sl_execution_session',
]

const migration: MigrationModule = {
  ...SESSION_DIRECTORY_MIGRATION,
  up(port) {
    for (const statement of DIRECTORY_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    const found = rowsOf(
      port,
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('sl_session_list', 'sl_session_archive', 'sl_pending_idx', 'sl_scope_idx', 'sl_execution_session') LIMIT 5`,
    )
    const names = new Set(found.map(row => text(row['name'])))
    const missing = DIRECTORY_TABLES.filter(name => !names.has(name))
    return missing.length === 0
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: `missing tables: ${missing.join(',')}` }
  },
}
export default migration
