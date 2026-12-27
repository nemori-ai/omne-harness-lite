import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { MORE_OF_COPIES_MIGRATION, SORTING, SORTING_LINE } from './schema.ts'

/** What is told of a copy beside where it stands; null in one that was built before. A sixth migration. */
export default {
  ...MORE_OF_COPIES_MIGRATION,
  up(port) {
    port.execute('ALTER TABLE ws_copies ADD COLUMN more TEXT', [])
    port.execute(
      `CREATE INDEX ws_landings_sorting ON ws_landings(${SORTING_LINE}) WHERE ${SORTING} = 'asked'`,
      [],
    )
  },
  verify(port) {
    port.execute('SELECT more FROM ws_copies LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
