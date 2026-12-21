import { parseMessageId, type MessageId } from '@omne-harness/message'
import type { ModelFailure } from '@omne-harness/model-contract'
import type { ProviderDiagnostic, TransportFact } from '@omne-harness/model-contract/provider'
import { wellFormed } from './judge.ts'
import type { CallDocument, DispatchDocument } from './types.ts'
import { invalid } from './value.ts'

export function diagnosticFact(
  dispatch: DispatchDocument,
  diagnostic: ProviderDiagnostic,
): ModelFailure | null {
  if (!wellFormed(diagnostic)) return invalid('diagnostic', 'shape')
  dispatch.diagnostics = [...dispatch.diagnostics, structuredClone(diagnostic)]
  return null
}

export function notAcceptedFact(
  call: CallDocument,
  dispatch: DispatchDocument,
  messages: readonly MessageId[],
): ModelFailure | null {
  if (
    call.request?.kind !== 'llm' ||
    messages.length === 0 ||
    !messages.every(message => typeof message === 'string' && parseMessageId(message).ok)
  )
    return invalid('replay-not-accepted', 'messages')
  const notAccepted = [...new Set([...(dispatch.record.notAccepted ?? []), ...messages])]
  dispatch.record = { ...dispatch.record, notAccepted }
  return null
}

const MAX_REQUEST_BYTES = 256
/** The first identity the upstream gave the request is kept; an empty or oversized one is not an identity. */
export function responseFact(
  dispatch: DispatchDocument,
  request: string | null,
): ModelFailure | null {
  if (request !== null && typeof request !== 'string') return invalid('response', 'request')
  if (
    dispatch.record.request === undefined &&
    request !== null &&
    request !== '' &&
    Buffer.byteLength(request) <= MAX_REQUEST_BYTES
  )
    dispatch.record = { ...dispatch.record, request }
  return null
}

/** A job handle is written once, with the save that received it; a later submission is not this dispatch's.
 * Its id is the upstream's identity of the request it took: kept as the request when none was named,
 * so the cost of a job settled before it finished is still looked up after the fact. */
export function submittedFact(
  dispatch: DispatchDocument,
  job: Extract<TransportFact, { kind: 'submitted' }>['job'],
): ModelFailure | null {
  if (dispatch.record.job !== undefined) return invalid('job', 'duplicate')
  dispatch.record = { ...dispatch.record, job: structuredClone(job) }
  return responseFact(dispatch, job.id)
}

export function connectRetryFact(dispatch: DispatchDocument, reason: string): ModelFailure | null {
  if (reason !== 'connect-failed' && reason !== 'connect-timeout')
    return invalid('connect-retry', 'reason')
  dispatch.record = {
    ...dispatch.record,
    connectRetries: [...(dispatch.record.connectRetries ?? []), reason],
  }
  return null
}
