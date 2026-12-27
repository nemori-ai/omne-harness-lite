import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { COPIES_MIGRATION, COPY_TABLES } from './schema.ts'

/** The copies, who may land in each source and what is on record of it, the landings, and the word that is owed. A fifth migration. */
export default {
  ...COPIES_MIGRATION,
  up(port) {
    for (const statement of [
      'CREATE TABLE ws_copies (copy TEXT PRIMARY KEY, workspace TEXT NOT NULL, tenant TEXT NOT NULL, line TEXT NOT NULL, source TEXT NOT NULL, start TEXT NOT NULL, base TEXT NOT NULL, name TEXT NOT NULL, branch TEXT, directory TEXT NOT NULL, state TEXT NOT NULL, is_open INTEGER NOT NULL, why TEXT, last TEXT, changed_ms INTEGER NOT NULL, is_cleared INTEGER NOT NULL, laid_as TEXT NOT NULL)',
      'CREATE INDEX ws_copies_open ON ws_copies(tenant, workspace) WHERE is_open = 1',
      'CREATE INDEX ws_copies_workspace ON ws_copies(workspace, is_open)',
      'CREATE INDEX ws_copies_laid_out ON ws_copies(is_cleared) WHERE is_cleared = 0',
      'CREATE INDEX ws_copies_line ON ws_copies(tenant, line)',
      'CREATE TABLE ws_landing_sources (source TEXT PRIMARY KEY, standing TEXT NOT NULL, due_ms INTEGER)',
      'CREATE INDEX ws_landing_sources_due ON ws_landing_sources(due_ms, source) WHERE due_ms IS NOT NULL',
      'CREATE TABLE ws_landing_works (source TEXT PRIMARY KEY, work TEXT NOT NULL)',
      'CREATE TABLE ws_landings (landing TEXT PRIMARY KEY, source TEXT NOT NULL, position INTEGER NOT NULL, undoes TEXT, kept_until_ms INTEGER NOT NULL, record TEXT NOT NULL)',
      'CREATE UNIQUE INDEX ws_landings_position ON ws_landings(source, position)',
      'CREATE INDEX ws_landings_undoes ON ws_landings(undoes) WHERE undoes IS NOT NULL',
      'CREATE INDEX ws_landings_kept ON ws_landings(kept_until_ms)',
      'CREATE TABLE ws_landing_tellings (telling TEXT PRIMARY KEY, since_ms INTEGER NOT NULL, record TEXT NOT NULL)',
      'CREATE INDEX ws_landing_tellings_since ON ws_landing_tellings(since_ms, telling)',
    ])
      port.execute(statement, [])
  },
  verify(port) {
    for (const table of COPY_TABLES) port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
