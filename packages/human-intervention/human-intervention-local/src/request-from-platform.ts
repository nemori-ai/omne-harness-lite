import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { addColumn, fromPlatformDdl } from './relational-ddl.ts'
import { FROM_PLATFORM_MIGRATION } from './request-schema.ts'
export default {
  ...FROM_PLATFORM_MIGRATION,
  ...addColumn(fromPlatformDdl('hi_decisions_v2'), 'hi_decisions_v2', 'from_platform'),
} satisfies MigrationModule
