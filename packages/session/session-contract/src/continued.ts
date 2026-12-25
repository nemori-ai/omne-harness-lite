import { rejected } from './decision-support.ts'
import { sourceTermsOf } from './decide-intake.ts'
import type { InputId, SessionId, SessionOperationId } from './identity.ts'
import type { DecideReads, Decision } from './judgments.ts'
import { deriveSessionOperation } from './operations.ts'
import type { RoutedInput, WorkSnapshot } from './values.ts'

/** The operation an input goes on under into a session that continues the work: by it that session knows a forward. */
export const forwardOperation = (session: SessionId, input: InputId): SessionOperationId =>
  deriveSessionOperation({ kind: 'continuity-forward', successor: session, input })

/** An input goes on to the session that continues the work, unless a person speaks in this one. Null: it is judged as in any session. */
export function continuedAnswer(
  snapshot: Pick<WorkSnapshot, 'session' | 'continuedBy'>,
  asked: Readonly<{ operation: SessionOperationId; value: RoutedInput }>,
  reads: DecideReads,
): Decision | null {
  const { session, continuedBy: successor } = snapshot
  const { operation, value } = asked
  if (successor === undefined || value.kind !== 'ordinary') return null
  if (operation === forwardOperation(session, value.input))
    return rejected({ kind: 'continued', successor })
  const terms = sourceTermsOf(reads)
  if (terms.kind === 'rejected') return terms
  return terms.kind === 'admitted' && terms.spoken !== true
    ? rejected({ kind: 'continued', successor })
    : null
}
