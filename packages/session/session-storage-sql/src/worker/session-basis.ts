import type { JsonValue } from '@omne-harness/sql-contract'
import type { ParticipantPort } from '@omne-harness/sql-contract/worker'
import {
  SESSION_COMMIT_BASIS,
  SessionCommitBasisSchema,
  ordinarySessionFacts,
  permissionAssignmentFacts,
  sessionCommitDigest,
  type SessionCommitBasis,
} from '../commit-basis.ts'

/** The basis of the commit, bound to the facts as they were sent; what they mean is judged ordinary or not. */
export function readSessionBasis(
  sent: Readonly<Record<string, JsonValue>>,
  meant: Readonly<Record<string, JsonValue>>,
  port: ParticipantPort,
): SessionCommitBasis | null {
  const parsed = SessionCommitBasisSchema.safeParse(port.requireFact(SESSION_COMMIT_BASIS))
  if (
    !parsed.success ||
    parsed.data.commandsDigest !== sessionCommitDigest([{ participant: 'session', facts: sent }])
  )
    return null
  const basis = parsed.data
  const accepted =
    basis.kind === 'ordinary' ? ordinarySessionFacts(meant) : permissionAssignmentFacts(meant)
  return accepted ? basis : null
}
