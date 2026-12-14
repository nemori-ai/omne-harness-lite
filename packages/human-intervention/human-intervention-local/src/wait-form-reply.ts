import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { formInboxDdl } from './relational-ddl.ts'
import { addColumnByRebuild } from './table-rebuild.ts'
import { WAIT_FORM_REPLY_MIGRATION } from './wait-schema.ts'
export default {
  ...WAIT_FORM_REPLY_MIGRATION,
  ...addColumnByRebuild(
    {
      table: 'hi_wait_inbox_v2',
      ddl: formInboxDdl,
      dependents: ['hi_wait_receipts_v2', 'hi_wait_pending_v2'],
      counted: true,
    },
    'reply_form',
  ),
} satisfies MigrationModule
