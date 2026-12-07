import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { FILTER_MIGRATION, SUBSCRIPTIONS_TABLE } from './schema.ts'

const COLUMNS = 'recipient, source, type, scope, filter, record'

/** A subscription's key gains its filter. A migration may only touch tables its owner declares, so the rows move to a table keyed by it and leave the first one empty; a row written before has none. A migration that ran is never edited: this is a fifth one. */
export default {
  ...FILTER_MIGRATION,
  up(port) {
    port.execute(
      `CREATE TABLE ${SUBSCRIPTIONS_TABLE} (recipient TEXT NOT NULL, source TEXT NOT NULL, type TEXT NOT NULL, scope TEXT NOT NULL, filter TEXT NOT NULL, record TEXT NOT NULL, PRIMARY KEY(recipient, source, type, scope, filter))`,
      [],
    )
    port.execute(
      `CREATE INDEX ${SUBSCRIPTIONS_TABLE}_type ON ${SUBSCRIPTIONS_TABLE}(source, type)`,
      [],
    )
    port.execute(
      `INSERT INTO ${SUBSCRIPTIONS_TABLE} (${COLUMNS}) SELECT recipient, source, type, scope, '', record FROM nt_subscriptions ORDER BY rowid`,
      [],
    )
    port.execute('DELETE FROM nt_subscriptions', [])
  },
  verify(port) {
    port.execute(`SELECT ${COLUMNS} FROM ${SUBSCRIPTIONS_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
