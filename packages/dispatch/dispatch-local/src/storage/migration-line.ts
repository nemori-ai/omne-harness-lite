import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { LINE_MIGRATION } from './schema.ts'

/** A dispatch recorded before lines were is of a session that took no work over: the session is its own line. */
const STATEMENTS = [
  "ALTER TABLE dp_dispatches ADD COLUMN line TEXT NOT NULL DEFAULT ''",
  'UPDATE dp_dispatches SET line = dispatcher',
  'CREATE INDEX dp_dispatches_line ON dp_dispatches(line, open)',
]

export default {
  ...LINE_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    port.execute('SELECT line FROM dp_dispatches LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
