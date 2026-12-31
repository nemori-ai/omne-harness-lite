import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import { keep } from './reviews.ts'
import { PARTICIPANT, PROTOCOL } from './schema.ts'

export default {
  participant: PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    if (facts['script'] !== 'keep') return { kind: 'failed', diagnostic: 'unknown_guardian_script' }
    return { kind: 'participated', response: keep(port, facts['command']) }
  },
} satisfies ParticipantModule
