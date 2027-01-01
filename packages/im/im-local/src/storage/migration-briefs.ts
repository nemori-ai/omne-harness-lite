import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { BRIEF_MIGRATION, BRIEF_TABLE, OPENED_TABLE } from './schema.ts'

export default {
  ...BRIEF_MIGRATION,
  up(port) {
    for (const statement of [
      `CREATE TABLE ${BRIEF_TABLE} (id TEXT NOT NULL PRIMARY KEY, version INTEGER NOT NULL, brief TEXT NOT NULL)`,
      `CREATE TABLE ${OPENED_TABLE} (session TEXT NOT NULL PRIMARY KEY, state TEXT NOT NULL, opened TEXT NOT NULL)`,
      `CREATE INDEX im_opened_here ON ${OPENED_TABLE}(session) WHERE state <> 'gone'`,
    ])
      port.execute(statement, [])
  },
  verify(port) {
    port.execute(`SELECT * FROM ${BRIEF_TABLE} LIMIT 0`, [])
    port.execute(`SELECT * FROM ${OPENED_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
