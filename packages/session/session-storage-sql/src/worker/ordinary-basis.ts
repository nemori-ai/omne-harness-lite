import type { ParticipantModule } from '@omne-harness/sql-contract/worker'
import {
  SESSION_COMMIT_BASIS,
  SESSION_ORDINARY_BASIS,
  SessionOrdinaryFactsSchema,
} from '../commit-basis.ts'

// Whether the command is an ordinary one is judged by the Session participant, which holds it.
const participant: ParticipantModule = {
  participant: SESSION_ORDINARY_BASIS,
  protocol: '1',
  execute(facts, port) {
    const parsed = SessionOrdinaryFactsSchema.safeParse(facts)
    if (!parsed.success)
      return { kind: 'unsupported', basis: { reason: 'not the digest of a Session command' } }
    port.provideFact(SESSION_COMMIT_BASIS, { kind: 'ordinary', ...parsed.data })
    return { kind: 'participated', response: null }
  },
}
export default participant
