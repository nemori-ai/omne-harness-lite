import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DIRECTORY_PINNED_MIGRATION } from '../session-projection.ts'
import { rowsOf } from './support.ts'

export const DIRECTORY_PINNED_STATEMENTS: readonly string[] = [
  'ALTER TABLE sl_session_list ADD COLUMN pinned_at TEXT',
  'ALTER TABLE sl_session_list ADD COLUMN background_calls INTEGER NOT NULL DEFAULT 0',
  `CREATE INDEX sl_session_list_pinned_idx
    ON sl_session_list (tenant, pinned_at DESC, session) WHERE pinned_at IS NOT NULL`,
]

const migration: MigrationModule = {
  ...DIRECTORY_PINNED_MIGRATION,
  up(port) {
    for (const statement of DIRECTORY_PINNED_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    rowsOf(port, 'SELECT pinned_at, background_calls FROM sl_session_list LIMIT 1', [])
    return { kind: 'verified' }
  },
}
export default migration
