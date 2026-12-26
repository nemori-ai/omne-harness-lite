import { DRB_KIND } from '@omne-harness/drb-contract'
import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { HOLDERS_MIGRATION, ROW_LIMIT } from './schema.ts'

const STATEMENTS = [
  'CREATE TABLE drb_holders (inner TEXT NOT NULL, holder TEXT NOT NULL, PRIMARY KEY(inner, holder)) WITHOUT ROWID',
  'CREATE INDEX drb_holders_holder ON drb_holders(holder)',
  "CREATE INDEX drb_drbs_in_use ON drb_drbs(id) WHERE state = 'open' AND unused = 0",
]
const INDEXES = ['drb_drbs_in_use', 'drb_holders_holder']

type Row = Readonly<{
  definition: Readonly<{
    members: readonly Readonly<{ ref: { kind: string; identity: string } }>[]
  }>
}>

/** Which DRB holds which, from the members each was stored with. */
export default {
  ...HOLDERS_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
    let after = ''
    for (;;) {
      const { rows } = port.execute(
        'SELECT id, record FROM drb_drbs WHERE id > ? ORDER BY id LIMIT ?',
        [after, ROW_LIMIT],
      )
      for (const [id, record] of rows) {
        const { members } = (JSON.parse(String(record)) as Row).definition
        const inner = members.filter(({ ref }) => ref.kind === DRB_KIND)
        for (const drb of new Set(inner.map(({ ref }) => ref.identity)))
          port.execute('INSERT INTO drb_holders (inner, holder) VALUES (?, ?)', [drb, String(id)])
        after = String(id)
      }
      if (rows.length < ROW_LIMIT) return
    }
  },
  verify(port) {
    port.execute('SELECT inner, holder FROM drb_holders LIMIT 0', [])
    const found = port.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('drb_drbs_in_use', 'drb_holders_holder')",
      [],
    ).rows
    return found.length === INDEXES.length
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: `one of ${INDEXES.join(', ')} is missing` }
  },
} satisfies MigrationModule
