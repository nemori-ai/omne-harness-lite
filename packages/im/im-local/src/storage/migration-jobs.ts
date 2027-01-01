import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { JOB_MIGRATION, JOB_TABLE } from './schema.ts'

export default {
  ...JOB_MIGRATION,
  up(port) {
    for (const statement of [
      `CREATE TABLE ${JOB_TABLE} (id TEXT NOT NULL PRIMARY KEY, revision INTEGER NOT NULL, state TEXT NOT NULL, due TEXT, at TEXT NOT NULL, job TEXT NOT NULL)`,
      `CREATE INDEX im_job_due ON ${JOB_TABLE}(due) WHERE due IS NOT NULL`,
      `CREATE INDEX im_job_open ON ${JOB_TABLE}(id) WHERE state <> 'over'`,
    ])
      port.execute(statement, [])
  },
  verify(port) {
    port.execute(`SELECT * FROM ${JOB_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
