import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  SECRET_REVISION_PARTICIPANT,
  SECRET_REVISION_TABLE,
  secretRevisionFactSchema,
} from './secret-revision.ts'

export default {
  ...SECRET_REVISION_PARTICIPANT,
  execute(facts, port) {
    const parsed = secretRevisionFactSchema.safeParse(facts)
    if (!parsed.success) return { kind: 'failed', diagnostic: 'secret_revision_invalid_input' }
    const row = port.execute(
      `SELECT revision FROM ${SECRET_REVISION_TABLE} WHERE scope_key = ? LIMIT 1`,
      [parsed.data.tenantRef],
    ).rows[0]
    const revision = (row === undefined ? 0 : Number(row[0])) + 1
    port.execute(
      `INSERT INTO ${SECRET_REVISION_TABLE} (scope_key, revision) VALUES (?, ?) ON CONFLICT(scope_key) DO UPDATE SET revision = excluded.revision`,
      [parsed.data.tenantRef, revision],
    )
    return { kind: 'participated', response: { kind: 'bumped', revision } }
  },
} satisfies ParticipantModule
