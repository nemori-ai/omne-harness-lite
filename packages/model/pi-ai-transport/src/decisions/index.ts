import type { Outcome } from '@omne-harness/operation-result'
import type { JsonLimits } from '@omne-harness/json-text'
import { checkJsonLimits, type PiCredentialSlot, type PiRoute } from '../config.ts'
import { isPlainHttpsUrl, startExchange, type HttpExchange } from '../http.ts'
import { isPositiveInteger, isTimerDuration } from '../limits.ts'
import { networkInternalsOf, type NetworkResources } from '../network.ts'
import { prepareDecision } from './codec.ts'
import type { DecisionFailure, DecisionRequest, DecisionResponse } from './contract.ts'
import { decisionFailure, readDecisionExchange } from './exchange.ts'
import { DECISION_WIRES } from './wire.ts'

export { bindDecisions, type DecisionsRecordData } from './binding.ts'
export type * from './contract.ts'

export type DecisionsConfig = Readonly<{
  network: NetworkResources
  credential: PiCredentialSlot
  /** The provider asset supplies the endpoint and the bearer item. */
  route: PiRoute
  timeoutMs: number
  maxRequestBytes: number
  /** The most questions one request may ask; null when the model states no limit. */
  maxQuestions: number | null
  responseLimits: JsonLimits
}>

export interface Decisions {
  decide(
    request: DecisionRequest,
    signal: AbortSignal,
  ): Promise<Outcome<DecisionResponse, DecisionFailure>>
}

/** Credential providers may throw; diagnostics must never contain their exception text. */
function bearer(slot: PiCredentialSlot, item: string): string | undefined {
  try {
    return slot.read()?.get(item)
  } catch {
    return undefined
  }
}

/** One authorized dispatch through the caller's network pool. Never retries after an uncertain send. */
export function createDecisions(config: DecisionsConfig): Decisions {
  const network = networkInternalsOf(config.network)
  const endpoint = config.route.endpoints.decisions
  if (endpoint === undefined || endpoint.endMarker !== null || config.route.auth?.kind !== 'bearer')
    throw new RangeError('a Decisions JSON endpoint with bearer credentials is required')
  const url = new URL(endpoint.url)
  const item = config.route.auth.item
  const { timeoutMs: timeout, maxRequestBytes: requestLimit, maxQuestions, credential } = config
  const limits = checkJsonLimits(config.responseLimits)
  if (
    !isPlainHttpsUrl(url) ||
    !item ||
    !isTimerDuration(timeout) ||
    !isPositiveInteger(requestLimit) ||
    (maxQuestions !== null && !isPositiveInteger(maxQuestions)) ||
    typeof credential?.read !== 'function'
  )
    throw new RangeError('invalid Decisions configuration')
  return {
    async decide(request, signal) {
      if (signal.aborted) return decisionFailure('cancelled', 'not-sent')
      if (network.closed) return decisionFailure('unavailable', 'not-sent')
      const fixed = prepareDecision(request, { maxRequestBytes: requestLimit, maxQuestions })
      if (fixed === null) return decisionFailure('invalid-request', 'not-sent')
      const deadline = AbortSignal.timeout(timeout)
      const until = AbortSignal.any([signal, deadline])
      const seat = await network.capacity.reserve(until)
      if (seat === undefined)
        return decisionFailure(
          signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'unavailable',
          'not-sent',
        )
      let active: HttpExchange | undefined
      try {
        const secret = bearer(credential, item)
        if (!secret || !/^[\x21-\x7e]+$/.test(secret))
          return decisionFailure('credential-unavailable', 'not-sent')
        const started = startExchange(
          network,
          {
            url,
            headers: {
              authorization: `Bearer ${secret}`,
              'content-type': 'application/json',
              accept: 'application/json',
            },
            body: fixed.body,
            reservation: seat,
            connectTimeoutMs: timeout,
            maxErrorBodyBytes: limits.maxBytes,
          },
          until,
        )
        if (started.kind !== 'started')
          return decisionFailure(
            signal.aborted ? 'cancelled' : deadline.aborted ? 'timeout' : 'unavailable',
            'not-sent',
          )
        active = started.exchange
        const answer = await readDecisionExchange(
          active,
          fixed.questions,
          DECISION_WIRES.decisions,
          limits,
          until,
        )
        if (
          'failure' in answer &&
          answer.failure.kind === 'cancelled' &&
          deadline.aborted &&
          !signal.aborted
        )
          return decisionFailure('timeout', answer.failure.dispatch)
        return answer
      } finally {
        if (active !== undefined) {
          active.stop()
          await active.stopped
        } else seat.release()
      }
    },
  }
}
