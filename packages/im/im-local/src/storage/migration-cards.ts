import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { CARD_MIGRATION, CARD_TABLE } from './schema.ts'

export default {
  ...CARD_MIGRATION,
  up(port) {
    for (const statement of [
      `CREATE TABLE ${CARD_TABLE} (mark TEXT NOT NULL PRIMARY KEY, account TEXT NOT NULL, card TEXT NOT NULL, message TEXT, state TEXT NOT NULL, at TEXT NOT NULL, shown TEXT NOT NULL)`,
      `CREATE INDEX im_card_open ON ${CARD_TABLE}(account) WHERE state <> 'ended'`,
      `CREATE INDEX im_card_card ON ${CARD_TABLE}(account, card)`,
      `CREATE INDEX im_card_message ON ${CARD_TABLE}(account, message) WHERE message IS NOT NULL`,
    ])
      port.execute(statement, [])
  },
  verify(port) {
    port.execute(`SELECT * FROM ${CARD_TABLE} LIMIT 0`, [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
