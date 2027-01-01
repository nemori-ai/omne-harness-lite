import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { FIRST_TABLES, MIGRATION } from './schema.ts'

const STATEMENTS = [
  'CREATE TABLE im_exchange (id TEXT NOT NULL PRIMARY KEY, version INTEGER NOT NULL, account TEXT NOT NULL, place TEXT NOT NULL, state TEXT NOT NULL, home TEXT, session TEXT, last_at TEXT NOT NULL, due TEXT, exchange TEXT NOT NULL)',
  'CREATE INDEX im_exchange_due ON im_exchange(due) WHERE due IS NOT NULL',
  'CREATE INDEX im_exchange_session ON im_exchange(session) WHERE session IS NOT NULL',
  "CREATE INDEX im_exchange_going ON im_exchange(account, place) WHERE state <> 'over'",
  'CREATE INDEX im_exchange_last ON im_exchange(last_at)',
  'CREATE TABLE im_key (key TEXT NOT NULL PRIMARY KEY, exchange TEXT NOT NULL)',
  'CREATE TABLE im_message (account TEXT NOT NULL, id TEXT NOT NULL, exchange TEXT NOT NULL, no INTEGER NOT NULL, ours INTEGER NOT NULL, at TEXT NOT NULL, word TEXT, PRIMARY KEY (account, id))',
  'CREATE INDEX im_message_kept ON im_message(exchange, no) WHERE word IS NOT NULL',
  'CREATE INDEX im_message_ours ON im_message(exchange, at) WHERE ours = 1',
  'CREATE INDEX im_message_at ON im_message(at) WHERE word IS NULL',
  'CREATE TABLE im_sending (id TEXT NOT NULL PRIMARY KEY, revision INTEGER NOT NULL, due TEXT, sending TEXT NOT NULL)',
  'CREATE INDEX im_sending_due ON im_sending(due) WHERE due IS NOT NULL',
  'CREATE TABLE im_account (id TEXT NOT NULL PRIMARY KEY, cursor TEXT, marks INTEGER, standing TEXT)',
  'CREATE TABLE im_owed (id TEXT NOT NULL PRIMARY KEY, owed TEXT NOT NULL)',
]

export default {
  ...MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    for (const table of FIRST_TABLES) port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
