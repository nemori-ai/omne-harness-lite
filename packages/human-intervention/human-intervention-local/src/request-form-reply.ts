import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { formDecisionsDdl } from './relational-ddl.ts'
import { FORM_REPLY_MIGRATION } from './request-schema.ts'
import { addColumnByRebuild } from './table-rebuild.ts'
export default {
  ...FORM_REPLY_MIGRATION,
  ...addColumnByRebuild(
    { table: 'hi_decisions_v2', ddl: formDecisionsDdl, dependents: [], counted: false },
    'reply_form',
  ),
} satisfies MigrationModule
