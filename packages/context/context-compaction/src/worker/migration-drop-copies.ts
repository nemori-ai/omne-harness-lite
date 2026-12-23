import type { MigrationModule } from '@omne-harness/sql-contract/worker'

/** A task named its input by value before this: its record held a copy of the history, and no longer reads. The agent
 *  asks again for a task it still waits for, so nothing is lost with them. */
const migration: MigrationModule = {
  owner: 'context.compaction.tasks',
  id: '002-drop-copies',
  up(port) {
    port.execute('DELETE FROM cc_content', [])
    port.execute('DELETE FROM cc_task', [])
  },
  verify() {
    return { kind: 'verified' }
  },
}
export default migration
