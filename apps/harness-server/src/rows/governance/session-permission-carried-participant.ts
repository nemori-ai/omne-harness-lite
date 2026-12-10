import { governanceDefinitionProjectionFact } from '@omne-harness/governance-local'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  SESSION_PERMISSION_CARRIED,
  sessionPermissionSourcesSchema,
} from './session-permission-sources.ts'
import { targetSnapshotFact } from './target-snapshot.ts'

export default {
  ...SESSION_PERMISSION_CARRIED,
  execute(facts, port) {
    const parsed = sessionPermissionSourcesSchema.safeParse(facts)
    if (!parsed.success)
      return { kind: 'unsupported', basis: { reason: 'session-permission-carried-input' } }
    port.provideFact(governanceDefinitionProjectionFact, parsed.data.definition)
    if (parsed.data.snapshot !== null) port.provideFact(targetSnapshotFact, parsed.data.snapshot)
    return { kind: 'participated', response: null }
  },
} satisfies ParticipantModule
