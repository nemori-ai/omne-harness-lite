import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { SESSION_DIRECTORY_MIGRATION } from '../session-projection.ts'
import { rowsOf, text } from './support.ts'

// The final shape of the tenant domain's session view: no earlier migration of this owner ran, so
// the tables are created as they stand (the standing columns of the list included).
export const DIRECTORY_STATEMENTS: readonly string[] = [
  `CREATE TABLE sl_session_list (
    tenant TEXT NOT NULL, session TEXT NOT NULL, created_at TEXT, last_activity_at TEXT,
    lifecycle TEXT NOT NULL, title TEXT, version INTEGER NOT NULL, seq INTEGER NOT NULL DEFAULT 0,
    relation_kind TEXT NOT NULL DEFAULT 'main', parent TEXT, origin TEXT,
    root TEXT NOT NULL DEFAULT '', depth INTEGER NOT NULL DEFAULT 0,
    attendance TEXT NOT NULL DEFAULT 'attended', definition TEXT NOT NULL DEFAULT '',
    PRIMARY KEY (tenant, session)) STRICT`,
  `CREATE INDEX sl_session_list_activity_idx
    ON sl_session_list (tenant, last_activity_at DESC, session)`,
  `CREATE INDEX sl_session_list_parent_idx
    ON sl_session_list (tenant, parent, last_activity_at DESC, session)`,
  `CREATE INDEX sl_session_list_root_idx
    ON sl_session_list (tenant, root, last_activity_at DESC, session)`,
  `CREATE INDEX sl_session_list_origin_idx ON sl_session_list (tenant, origin)`,
  `CREATE TABLE sl_session_archive (
    tenant TEXT NOT NULL, session TEXT NOT NULL, archived_at TEXT, archived_by TEXT,
    PRIMARY KEY (tenant, session)) STRICT`,
  `CREATE INDEX sl_session_archive_idx
    ON sl_session_archive (tenant, archived_at DESC, session)`,
  `CREATE TABLE sl_pending_idx (
    tenant TEXT NOT NULL, reason TEXT NOT NULL, session TEXT NOT NULL,
    PRIMARY KEY (tenant, reason, session)) STRICT`,
  `CREATE TABLE sl_execution_session (
    tenant TEXT NOT NULL, execution TEXT NOT NULL, session TEXT NOT NULL,
    run TEXT NOT NULL, position INTEGER NOT NULL,
    PRIMARY KEY (tenant, execution)) STRICT`,
  `CREATE INDEX sl_execution_session_idx ON sl_execution_session (tenant, session)`,
  `CREATE TABLE sl_scope_idx (
    tenant TEXT NOT NULL, scope TEXT NOT NULL, session TEXT NOT NULL, generation TEXT NOT NULL,
    PRIMARY KEY (tenant, scope)) STRICT`,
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
