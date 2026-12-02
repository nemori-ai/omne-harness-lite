import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { DELIVERIES_MIGRATION, DELIVERIES_TABLES } from './dispatch-schema.ts'

/** Jobs concluded before there were deliveries deliver nothing: the table starts empty. */
export default {
  ...DELIVERIES_MIGRATION,
  up(port) {
    port.execute(
      'CREATE TABLE sc_job_deliveries (owner TEXT NOT NULL, job_id TEXT NOT NULL, item TEXT NOT NULL, state TEXT NOT NULL, delivery TEXT NOT NULL, PRIMARY KEY(owner, job_id, item))',
      [],
    )
    port.execute(
      "CREATE INDEX sc_job_deliveries_open ON sc_job_deliveries(owner, job_id) WHERE state IN ('pending', 'unknown')",
      [],
    )
  },
  verify(port) {
    for (const table of DELIVERIES_TABLES) port.execute(`SELECT * FROM ${table} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
