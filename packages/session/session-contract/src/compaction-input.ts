import type { InputId, SessionId, SessionOperationId } from './identity.ts'
import { digestOf } from './operations.ts'
import type { WorkSnapshot } from './values.ts'

export const compactionRequestOf = (session: SessionId, request: SessionOperationId) => ({
  kind: 'compaction-request',
  session,
  request,
})

/** The one input a session derives for a compaction request: the same request is the same input. */
export const compactionInputId = (session: SessionId, request: SessionOperationId): InputId =>
  `cr_${digestOf(compactionRequestOf(session, request))}` as InputId

/** The request itself is still open: it was delivered, and no compaction took it up. */
export const holdsTheRequest = (
  snapshot: Pick<WorkSnapshot, 'session' | 'compactionRequest' | 'pending' | 'taken'>,
): boolean => {
  const { session, compactionRequest: asked, pending, taken = [] } = snapshot
  return asked !== undefined && [...pending, ...taken].includes(compactionInputId(session, asked))
}

/** The Run that ends carried nothing but the request, and no compaction took it up: there was nothing to compact. */
export const endsWithTheRequestHeld = (
  snapshot: Pick<WorkSnapshot, 'run' | 'session' | 'compactionRequest' | 'handed'>,
): boolean => {
  const { run, session, compactionRequest: asked, handed } = snapshot
  if (run.kind !== 'active' || asked === undefined) return false
  const own = compactionInputId(session, asked)
  return [...run.initial, ...handed].every(input => input === own)
}
