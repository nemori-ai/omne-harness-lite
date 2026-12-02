import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { CONSUMERS_MIGRATION } from './schema.ts'

/** Who began and stopped using a DRB, found by the consumer without reading every record. */
const STATEMENT =
  "CREATE INDEX drb_records_consumer ON drb_records(json_extract(record, '$.what.consumer'), drb, seq) WHERE kind IN ('used', 'left')"

export default {
  ...CONSUMERS_MIGRATION,
  up(port) {
    port.execute(STATEMENT, [])
  },
  verify(port) {
    const found = port.execute(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'drb_records_consumer'",
      [],
    ).rows
    return found.length === 1
      ? { kind: 'verified' }
      : { kind: 'failed', diagnostic: 'drb_records_consumer is missing' }
  },
} satisfies MigrationModule
