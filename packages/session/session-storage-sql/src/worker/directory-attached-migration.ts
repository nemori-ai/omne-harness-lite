import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DIRECTORY_ATTACHED_MIGRATION } from '../session-projection.ts'
import { rowsOf } from './support.ts'

const migration: MigrationModule = {
  ...DIRECTORY_ATTACHED_MIGRATION,
  up(port) {
    port.execute(`ALTER TABLE sl_session_list ADD COLUMN attached TEXT NOT NULL DEFAULT '[]'`, [])
  },
  verify(port) {
    rowsOf(port, 'SELECT attached FROM sl_session_list LIMIT 1', [])
    return { kind: 'verified' }
  },
}
export default migration
