import type { WriteCommand } from '@omne-harness/im'
import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import { PARTICIPANT, PROTOCOL } from './schema.ts'
import { applied, forgotten } from './write.ts'

export default {
  participant: PARTICIPANT,
  protocol: PROTOCOL,
  execute(facts, port) {
    const { script, command } = facts
    if (script === 'write')
      return { kind: 'participated', response: applied(port, command as unknown as WriteCommand) }
    if (script === 'forgets' && typeof command === 'string')
      return { kind: 'participated', response: forgotten(port, command) }
    return { kind: 'failed', diagnostic: 'unknown_im_script' }
  },
} satisfies ParticipantModule
