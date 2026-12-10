import type { Outcome } from '@omne-harness/operation-result'
import { readJsonBytes, type JsonLimits } from '@omne-harness/json-text'
import { ResponseBodyStalledError, type HttpExchange } from '../http.ts'
import type { DecisionFailure, DecisionRequest, DecisionResponse } from './contract.ts'
import type { DecisionWire } from './wire.ts'

type DecisionReply = Outcome<DecisionResponse, DecisionFailure>

export function decisionFailure(
  kind: DecisionFailure['kind'],
  dispatch: DecisionFailure['dispatch'],
): DecisionReply {
  return { failure: { kind, dispatch } }
}

export async function readDecisionExchange(
  exchange: HttpExchange,
  questions: DecisionRequest['questions'],
  wire: DecisionWire,
  limits: JsonLimits,
  signal: AbortSignal,
): Promise<DecisionReply> {
  const result = await exchange.result
  const sent = exchange.requestMaySent() ? 'possibly-sent' : 'not-sent'
  switch (result.kind) {
    case 'connect-failed':
      return decisionFailure(result.timeout ? 'timeout' : 'unavailable', sent)
    case 'stalled':
      return decisionFailure('timeout', sent)
    case 'stopped':
      return decisionFailure(
        signal.aborted ? 'cancelled' : 'unavailable',
        result.responded ? 'responded' : sent,
      )
    case 'http-error':
      return { failure: { kind: 'http-error', status: result.status, dispatch: 'responded' } }
    case 'ok':
      break
  }
  const stream = result.body.claim()
  if (stream === undefined) return decisionFailure('unavailable', 'responded')
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for await (const chunk of stream) {
      size += chunk.byteLength
      if (size > limits.maxBytes) return decisionFailure('response-too-large', 'responded')
      chunks.push(chunk)
    }
  } catch (error) {
    if (signal.aborted) return decisionFailure('cancelled', 'responded')
    return decisionFailure(
      error instanceof ResponseBodyStalledError ? 'timeout' : 'unavailable',
      'responded',
    )
  }
  const bytes = Buffer.concat(chunks)
  const parsed = readJsonBytes(bytes, limits)
  if (parsed.kind !== 'ok') return decisionFailure('invalid-response', 'responded')
  const value: unknown = JSON.parse(bytes.toString('utf8'))
  const read = wire.read(value, questions)
  return read !== null ? { ok: read } : decisionFailure('invalid-response', 'responded')
}
