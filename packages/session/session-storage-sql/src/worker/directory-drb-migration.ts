import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DIRECTORY_DRB_MIGRATION, DRB_UNKNOWN } from '../session-projection.ts'
import { rowsOf } from './support.ts'

// Unknown until the row is written again: which DRB a session selects was not kept before.
const migration: MigrationModule = {
  ...DIRECTORY_DRB_MIGRATION,
  up(port) {
    port.execute(
      `ALTER TABLE sl_session_list ADD COLUMN selected_drb TEXT NOT NULL DEFAULT '${DRB_UNKNOWN}'`,
      [],
    )
    port.execute(
      'CREATE INDEX sl_session_list_drb_idx ON sl_session_list (tenant, selected_drb)',
      [],
    )
  },
  verify(port) {
    rowsOf(port, 'SELECT selected_drb FROM sl_session_list LIMIT 1', [])
    return { kind: 'verified' }
  },
}
export default migration
