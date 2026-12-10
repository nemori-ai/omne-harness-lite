import { governanceDefinitionProjectionFact } from '@omne-harness/governance-local'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import { SESSION_PERMISSION_SOURCES } from './session-permission-sources.ts'
import { targetSnapshotFact } from './target-snapshot.ts'

export default {
  ...SESSION_PERMISSION_SOURCES,
  execute(facts, port) {
    const definition = port.requireFact(governanceDefinitionProjectionFact)
    const snapshot = facts['mapped'] === true ? port.requireFact(targetSnapshotFact) : null
    return { kind: 'participated', response: { definition, snapshot } }
  },
} satisfies ParticipantModule
