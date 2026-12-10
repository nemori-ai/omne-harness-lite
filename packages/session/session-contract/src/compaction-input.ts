import type { InputId, SessionId, SessionOperationId } from './identity.ts'
import { digestOf } from './operations.ts'

export const compactionRequestOf = (session: SessionId, request: SessionOperationId) => ({
  kind: 'compaction-request',
  session,
  request,
})

/** The one input a session derives for a compaction request: the same request is the same input. */
export const compactionInputId = (session: SessionId, request: SessionOperationId): InputId =>
  `cr_${digestOf(compactionRequestOf(session, request))}` as InputId
