// The migration of the commit times and the session list (SPEC「提交的时刻与会话列表」). It creates the
// two tables and the activity index, then backfills one list item for each session that is already
// there, in the migration transaction: the lifecycle from the snapshot head, the title from the
// log, both times null. The precedent is `006-permission-current`.
// The commit times of a session: every commit writes the time it landed at. The directory the
// tenant domain reads is built by the session.directory migration from the projection, not here.
import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { SESSION_LIST_MIGRATION, SESSION_LIST_STATEMENTS, SESSION_LIST_TABLES } from './schema.ts'
import { rowsOf, text } from './support.ts'

const migration: MigrationModule = {
  ...SESSION_LIST_MIGRATION,
  up(port) {
    for (const statement of SESSION_LIST_STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    const found = rowsOf(
      port,
      `SELECT name FROM sqlite_schema WHERE type = 'table' AND name IN ('sl_commit_time') LIMIT 1`,
    )
    const names = new Set(found.map(row => text(row['name'])))
    const missing = SESSION_LIST_TABLES.filter(name => !names.has(name))
    return missing.length === 0
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: `missing tables: ${missing.join(',')}` }
  },
}
export default migration
