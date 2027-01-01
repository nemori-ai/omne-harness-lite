import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { addColumn, fromPlatformDdl } from './relational-ddl.ts'
import { WAIT_FROM_PLATFORM_MIGRATION } from './wait-schema.ts'
export default {
  ...WAIT_FROM_PLATFORM_MIGRATION,
  ...addColumn(fromPlatformDdl('hi_wait_inbox_v2'), 'hi_wait_inbox_v2', 'from_platform'),
} satisfies MigrationModule
