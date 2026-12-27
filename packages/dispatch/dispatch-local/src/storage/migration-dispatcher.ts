import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DISPATCHER_MIGRATION } from './schema.ts'

const PAGE = 1000

/** What a session dispatched is found by that session alone. The column stays and is not written: a migration may not drop one. */
export default {
  ...DISPATCHER_MIGRATION,
  up(port) {
    port.execute('DROP INDEX dp_dispatches_line', [])
    let after = ''
    for (;;) {
      const { rows } = port.execute(
        'SELECT id, record FROM dp_dispatches WHERE id > ? ORDER BY id LIMIT ?',
        [after, PAGE],
      )
      for (const [id, record] of rows) {
        const { line: _line, ...kept } = JSON.parse(String(record)) as { line?: unknown }
        after = String(id)
        port.execute('UPDATE dp_dispatches SET record = ? WHERE id = ?', [
          JSON.stringify(kept),
          after,
        ])
      }
      if (rows.length < PAGE) break
    }
  },
  verify(port) {
    const left = port.execute(
      "SELECT name FROM sqlite_schema WHERE type = 'index' AND name = 'dp_dispatches_line'",
      [],
    )
    return left.rows.length === 0
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'index_left: dp_dispatches_line' }
  },
} satisfies MigrationModule
