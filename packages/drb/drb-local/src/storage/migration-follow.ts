import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { FOLLOW_MIGRATION, FOLLOW_TABLES } from './schema.ts'

const STATEMENTS = [
  'CREATE TABLE drb_intents (key TEXT PRIMARY KEY, drb TEXT NOT NULL, record TEXT NOT NULL)',
  'CREATE INDEX drb_intents_drb ON drb_intents(drb)',
  'CREATE TABLE drb_feeds (key TEXT PRIMARY KEY, record TEXT NOT NULL)',
  'CREATE TABLE drb_written (key TEXT PRIMARY KEY, record TEXT NOT NULL)',
]

export default {
  ...FOLLOW_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    for (const table of FOLLOW_TABLES) port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
