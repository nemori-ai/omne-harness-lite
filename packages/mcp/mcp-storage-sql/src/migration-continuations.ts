import type { MigrationModule } from '@omne-harness/sql-contract/worker'
import { CONTINUATION_MIGRATION } from './schema.ts'

const STATEMENTS = [
  'DROP TABLE mcp_continuations',
  'CREATE TABLE mcp_continuations (tenant TEXT NOT NULL, invocation TEXT NOT NULL, checkpoint TEXT NOT NULL, PRIMARY KEY(tenant, invocation, checkpoint))',
]

export default {
  ...CONTINUATION_MIGRATION,
  up(port) {
    for (const statement of STATEMENTS) port.execute(statement, [])
  },
  verify(port) {
    port.execute('SELECT invocation FROM mcp_continuations LIMIT 0', [])
    return { kind: 'verified' }
  },
} satisfies MigrationModule
