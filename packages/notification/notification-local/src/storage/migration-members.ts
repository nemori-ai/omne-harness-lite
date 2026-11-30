import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MEMBERS_MIGRATION, MEMBERS_TABLE } from './schema.ts'

/** Which unit of which destination held which notification. A migration that ran is never edited: this is a second one. */
export default {
  ...MEMBERS_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${MEMBERS_TABLE} (recipient TEXT NOT NULL, destination TEXT NOT NULL, source TEXT NOT NULL, event_id TEXT NOT NULL, unit TEXT NOT NULL, kind TEXT NOT NULL, formed_at TEXT NOT NULL, PRIMARY KEY(recipient, destination, source, event_id, unit))`,
      [],
    )
    port.execute(
      `CREATE INDEX nt_unit_members_notification ON ${MEMBERS_TABLE}(recipient, source, event_id)`,
      [],
    )
  },
  verify(port) {
    port.execute(`SELECT * FROM ${MEMBERS_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
