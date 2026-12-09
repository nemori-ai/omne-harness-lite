import type { MigrationModule, MigrationPort } from '@omne-harness/sql-contract/worker'

export const GOVERNANCE_LEASE_MIGRATION = {
  owner: 'governance.activation',
  id: 'governance-relations-2',
}
/** The lease table again, with one change: an operation holds a lease for each definition, not one. */
const LEASES = `CREATE TABLE gc_contribution (
    scope_key TEXT NOT NULL,
    registration_id TEXT NOT NULL,
    contributor_id TEXT NOT NULL,
    generation TEXT NOT NULL,
    epoch TEXT NOT NULL,
    registrar_ref TEXT NOT NULL,
    definition_key TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('active','released')),
    registration_operation_id TEXT NOT NULL,
    PRIMARY KEY (scope_key, registration_id),
    UNIQUE (scope_key, registrar_ref, registration_operation_id, definition_key),
    UNIQUE (scope_key, registration_id, definition_key, epoch),
    FOREIGN KEY (scope_key) REFERENCES gc_scope(scope_key),
    FOREIGN KEY (definition_key) REFERENCES gc_definition(definition_key)
  ) WITHOUT ROWID, STRICT`
const INDEX =
  'CREATE INDEX gc_contribution_current ON gc_contribution(scope_key, epoch, state, definition_key, registration_id)'
/** From the lease down: the rows are put back in this order and taken out in the reverse. */
const HELD = ['gc_contribution', 'gc_member', 'gc_member_target']
const ORPHAN = `SELECT 1 FROM gc_member m WHERE NOT EXISTS (
    SELECT 1 FROM gc_contribution c WHERE c.scope_key=m.scope_key AND c.registration_id=m.registration_id
      AND c.definition_key=m.definition_key AND c.epoch=m.epoch) LIMIT 1`

function refill(port: MigrationPort, table: string, rows: ReturnType<MigrationPort['execute']>) {
  const places = rows.columns.map(() => '?').join(',')
  for (const row of rows.rows) port.execute(`INSERT INTO ${table} VALUES (${places})`, row)
}

export default {
  ...GOVERNANCE_LEASE_MIGRATION,
  up(port) {
    const kept = HELD.map(table => port.execute(`SELECT * FROM ${table}`, []))
    for (const table of HELD.toReversed().slice(0, -1)) port.execute(`DELETE FROM ${table}`, [])
    port.execute('DROP TABLE gc_contribution', [])
    port.execute(LEASES, [])
    port.execute(INDEX, [])
    for (const [at, table] of HELD.entries()) {
      const rows = kept[at]
      if (rows !== undefined) refill(port, table, rows)
    }
  },
  verify(port) {
    port.execute(
      "SELECT registration_id FROM gc_contribution INDEXED BY gc_contribution_current WHERE scope_key='' LIMIT 0",
      [],
    )
    return port.execute(ORPHAN, []).rows.length === 0
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'a governance member has no lease after the rebuild' }
  },
} satisfies MigrationModule
