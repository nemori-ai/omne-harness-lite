import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MIGRATION, TABLES } from './schema.ts'

const STATEMENTS = [
  'CREATE TABLE drb_drbs (id TEXT PRIMARY KEY, state TEXT NOT NULL, updated_at TEXT NOT NULL, hay TEXT NOT NULL, last_seq INTEGER NOT NULL DEFAULT 0, record TEXT NOT NULL)',
  'CREATE INDEX drb_drbs_state ON drb_drbs(state, updated_at)',
  'CREATE TABLE drb_records (drb TEXT NOT NULL, seq INTEGER NOT NULL, kind TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(drb, seq))',
  'CREATE TABLE drb_requests (scope TEXT NOT NULL, request TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(scope, request))',
  'CREATE TABLE drb_outbox (id TEXT PRIMARY KEY, record TEXT NOT NULL)',
  'CREATE TABLE drb_pending (drb TEXT NOT NULL, member TEXT NOT NULL, event TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(drb, member, event))',
  'CREATE TABLE drb_graph (name TEXT PRIMARY KEY, version INTEGER NOT NULL)',
  'CREATE TABLE drb_adoptions (key TEXT PRIMARY KEY, drb TEXT NOT NULL, record TEXT NOT NULL)',
  'CREATE INDEX drb_adoptions_drb ON drb_adoptions(drb)',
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
