import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MIGRATION, TABLES } from './schema.ts'

const STATEMENTS = [
  'CREATE TABLE plugin_entries (plugin TEXT NOT NULL, key TEXT NOT NULL, kind TEXT NOT NULL, value TEXT, bytes INTEGER NOT NULL, generation TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY(plugin, key))',
  'CREATE TABLE plugin_chunks (plugin TEXT NOT NULL, key TEXT NOT NULL, generation TEXT NOT NULL, seq INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY(plugin, key, generation, seq))',
]

export default {
  ...MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    for (const table of TABLES) port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
