import type { MigrationModule } from '@omne-harness/sql-contract/worker'

export const CALL_LEFT_POSITION_MIGRATION = {
  owner: 'session',
  id: '016-call-left-producer-position',
} as const

const STATEMENTS: readonly string[] = [
  'DROP INDEX sl_call_left_producer_idx',
  'CREATE INDEX sl_call_left_producer_idx ON sl_call_left (tenant, session, producer, position) WHERE producer IS NOT NULL',
  'DROP INDEX sl_call_late_producer_idx',
  'CREATE INDEX sl_call_late_producer_idx ON sl_call_late (tenant, session, producer, position) WHERE producer IS NOT NULL',
]

const migration: MigrationModule = {
  ...CALL_LEFT_POSITION_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    const found = port.execute(
      "SELECT name FROM sqlite_schema WHERE type = 'index' AND name IN (?, ?) AND instr(sql, 'producer, position') > 0 LIMIT 2",
      ['sl_call_left_producer_idx', 'sl_call_late_producer_idx'],
    )
    return found.rows.length === 2
      ? { kind: 'verified' }
      : {
          kind: 'failed',
          diagnostic: 'the producer indices of the calls that left lack the position',
        }
  },
}
export default migration
