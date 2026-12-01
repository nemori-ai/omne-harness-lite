import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { PILE_EVENTS_MIGRATION } from './schema.ts'

/** The pile events each write keeps until they are told outside: one per pile per revision. */
const STATEMENT =
  'CREATE TABLE canvas_pile_events (tenant TEXT NOT NULL, canvas TEXT NOT NULL, revision INTEGER NOT NULL, pile TEXT NOT NULL, event TEXT NOT NULL, PRIMARY KEY (tenant, canvas, revision, pile))'

export default {
  ...PILE_EVENTS_MIGRATION,
  up(port) {
    port.execute(STATEMENT, [])
  },
  verify(port) {
    port.execute('SELECT * FROM canvas_pile_events LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
