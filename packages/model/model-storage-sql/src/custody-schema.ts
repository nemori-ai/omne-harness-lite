// Whether a call's result is still in producer custody, beside its packed state, so SQL counts the share.
// Filled from the calls that kept their request, the ones the earlier count held: their places come back.
import {
  unpackText,
  type MigrationModule,
  type MigrationPort,
  type QueryRows,
  type SqlCell,
} from '@omne-harness/sql-contract/worker'

export const CUSTODY_MIGRATION = Object.freeze({ owner: 'model', id: '006-call-producer-custody' })

const PAGE = 256

/** Only a state that reads as producer custody takes a place: one no reader can parse is no result to wait for. */
function inProducerCustody(state: SqlCell): boolean {
  try {
    if (!(state instanceof Uint8Array)) return false
    const parsed: unknown = JSON.parse(unpackText(state))
    return (parsed as { custody?: { kind?: unknown } } | null)?.custody?.kind === 'producer'
  } catch {
    return false
  }
}

function fill(port: MigrationPort): void {
  let after: readonly [SqlCell, SqlCell] | null = null
  for (;;) {
    const page: QueryRows['rows'] = port.execute(
      `SELECT tenant, call, state FROM md_call WHERE request IS NOT NULL${
        after === null ? '' : ' AND (tenant, call) > (?, ?)'
      } ORDER BY tenant, call LIMIT ${String(PAGE)}`,
      after === null ? [] : [...after],
    ).rows
    for (const [tenant, call, state] of page)
      if (inProducerCustody(state ?? null))
        port.execute('UPDATE md_call SET producer = 1 WHERE tenant = ? AND call = ?', [
          tenant ?? null,
          call ?? null,
        ])
    const last = page.at(-1)
    if (page.length < PAGE || last === undefined) return
    after = [last[0] ?? null, last[1] ?? null]
  }
}

function verify(port: MigrationPort): ReturnType<MigrationModule['verify']> {
  const column = port.execute(
    `SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'md_call' AND instr(sql, 'producer INTEGER') > 0 LIMIT 1`,
    [],
  )
  const index = port.execute(
    `SELECT 1 FROM sqlite_schema WHERE type = 'index' AND name = 'md_call_producer_idx' LIMIT 1`,
    [],
  )
  return column.rows.length === 1 && index.rows.length === 1
    ? { kind: 'verified' }
    : { kind: 'failed', diagnostic: 'missing column or index: md_call.producer' }
}

export const callCustodyMigration: MigrationModule = {
  owner: CUSTODY_MIGRATION.owner,
  id: CUSTODY_MIGRATION.id,
  up(port) {
    port.execute(
      'ALTER TABLE md_call ADD COLUMN producer INTEGER NOT NULL DEFAULT 0 CHECK (producer IN (0, 1))',
      [],
    )
    fill(port)
    port.execute('CREATE INDEX md_call_producer_idx ON md_call (tenant) WHERE producer = 1', [])
  },
  verify,
}
export default callCustodyMigration
