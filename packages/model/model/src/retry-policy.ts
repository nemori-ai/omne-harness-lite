import { countsAsTry } from './commands/attempts.ts'
import {
  EMPTY_FINISH,
  faultIsTransient,
  type Adoption,
  type DurableEvidence,
  type ModelFailure,
  type ModelFault,
  type RetryDecision,
  type RetryPosition,
} from '@omne-harness/model-contract'
import type {
  FixedRequestHead,
  ModelClock,
  ModelRetryPolicy,
} from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import { decideRetry, type RetryPolicy } from '@omne-harness/retry'
import { digest } from './commands/value.ts'
import { refusedBytes } from './refused-size.ts'

const OWNER = 'model-retry-policy'
const unavailable = (diagnostic: string) =>
  ({ failure: { kind: 'unavailable', dependency: OWNER, diagnostic } }) as const

type Decide<P> = Parameters<ModelRetryPolicy<P>['decide']>[0]

function evidenceOf(position: RetryPosition, decision: RetryDecision): DurableEvidence {
  return {
    owner: OWNER,
    record: position.operation,
    revision: '1',
    digest: digest({ position, decision }),
  }
}

export type ReplayResend = Readonly<{ max: number }>
export type SizeResend = Readonly<{ max: number }>

function resendOrStop<P>(input: Decide<P>, bound: ReplayResend, stop: RetryDecision) {
  const resends = input.dispatches.filter(d => d.replayResend === true).length
  const refused = input.dispatches.find(d => d.dispatch === input.position.dispatch)
  if (resends >= bound.max || refused === undefined) return stop
  const left = new Set(refused.unaccepted ?? [])
  if (!(refused.notAccepted ?? []).some(message => !left.has(message))) return stop
  return { kind: 'resend-unaccepted', supplier: refused.supplier } satisfies RetryDecision
}

/** Within two thirds of the refused size: the oldest media are left out, and of two alike the newer still goes. */
function smallerOrStop<P>(input: Decide<P>, bound: SizeResend, stop: RetryDecision): RetryDecision {
  const bytes = refusedBytes(input.failure)
  const refused = input.dispatches.find(d => d.dispatch === input.position.dispatch)
  const resends = input.dispatches.filter(d => d.sizeResend === true).length
  const media = refused?.materialization?.receipt.media ?? []
  if (bytes === null || refused === undefined || resends >= bound.max || media.length === 0)
    return stop
  return {
    kind: 'resend-smaller',
    supplier: refused.supplier,
    requestBytes: String(Math.floor((bytes * 2) / 3)),
  }
}

/** How long ago the call first failed: its earliest dispatch end; 0 when none is known. */
function sinceFirstFailure(dispatches: Decide<unknown>['dispatches'], now: string): number {
  let first = Infinity
  for (const dispatch of dispatches) {
    const at = Date.parse(dispatch.instants?.ended ?? '')
    if (at < first) first = at
  }
  const elapsed = Date.parse(now) - first
  return elapsed > 0 ? elapsed : 0
}

const mayPass = ({ cause, diagnostic }: ModelFault): boolean =>
  faultIsTransient(cause) || (cause === 'upstream-protocol' && diagnostic === EMPTY_FINISH)

function decisionOf<P>(
  input: Decide<P>,
  options: Pick<DefaultRetryPolicyOptions, 'policy' | 'replayResend' | 'sizeResend' | 'random'>,
  now: string,
): RetryDecision {
  const { request, dispatches, failure } = input
  const tries = dispatches.filter(countsAsTry)
  const stop: RetryDecision = { kind: 'stop', fault: failure }
  if (failure.cause === 'replay-rejected') return resendOrStop(input, options.replayResend, stop)
  if (failure.cause === 'input-over-limit') return smallerOrStop(input, options.sizeResend, stop)
  const sent = tries.length
  const supplier = request.fallback ? request.suppliers[sent] : request.suppliers[0]
  if (!mayPass(failure) || supplier === undefined) return stop
  const elapsedMs = sinceFirstFailure(tries, now)
  const next = decideRetry(options.policy, { failures: sent, elapsedMs }, options.random)
  if (next.kind === 'exhausted') return stop
  const delayMs = Math.max(next.delayMs, Number(failure.retryAfterMs ?? 0))
  if (elapsedMs + delayMs > options.policy.maxElapsedMs) return stop
  const notBefore = new Date(Date.parse(now) + delayMs).toISOString()
  return { kind: 'retry', supplier, notBefore, basis: request.retryPolicy } satisfies RetryDecision
}

type DefaultRetryPolicyOptions = Readonly<{
  adoption: Adoption
  policy: RetryPolicy
  replayResend: ReplayResend
  sizeResend: SizeResend
  clock: Pick<ModelClock, 'now'>
  random: () => number
}>

// The default policy of the product: with fallback each allowed supplier at most once in the
// declared order, without it the original supplier again after each delay, as often as the policy says.
export function createDefaultRetryPolicy<P>(
  options: DefaultRetryPolicyOptions,
): ModelRetryPolicy<P> {
  const provided = digest(options.adoption)
  return {
    async decide(input) {
      if (digest(input.position.policy) !== provided) return unavailable('policy-not-provided')
      const decision = decisionOf(input, options, options.clock.now())
      const { position } = input
      return { ok: { kind: 'decided', position, decision, source: evidenceOf(position, decision) } }
    },
    inspect: async () => unavailable('decision-kept-in-call-record'),
  }
}

export const NO_RESEND_RETRY_POLICY: Adoption = Object.freeze({
  owner: '@omne-harness/model',
  name: 'retry-policy/no-resend',
  revision: '1',
  digest: '3e1f84daa8210a4a3a0d9663f87239463caffca22dfff21d65e03124f2be2866',
})

/** The policy of a call that is sent once: whatever the failure, it stops on its first dispatch. */
export function createNoResendRetryPolicy<P>(): ModelRetryPolicy<P> {
  const provided = digest(NO_RESEND_RETRY_POLICY)
  return {
    async decide({ position, failure }) {
      if (digest(position.policy) !== provided) return unavailable('policy-not-provided')
      const decision: RetryDecision = { kind: 'stop', fault: failure }
      return { ok: { kind: 'decided', position, decision, source: evidenceOf(position, decision) } }
    },
    inspect: async () => unavailable('decision-kept-in-call-record'),
  }
}

export function routeRetryPolicies<P>(
  policies: readonly Readonly<{ adoption: Adoption; policy: ModelRetryPolicy<P> }>[],
): ModelRetryPolicy<P> {
  const named = new Map(policies.map(item => [digest(item.adoption), item.policy]))
  const of = (position: RetryPosition) => named.get(digest(position.policy))
  return {
    decide: async input =>
      (await of(input.position)?.decide(input)) ?? unavailable('policy-not-provided'),
    inspect: async input =>
      (await of(input.position)?.inspect(input)) ?? unavailable('policy-not-provided'),
  }
}

export function verifyRetryDecision(
  input: Readonly<{
    position: RetryPosition
    decision: RetryDecision
    source: DurableEvidence
    request: Pick<FixedRequestHead, 'retryPolicy'>
  }>,
): Outcome<DurableEvidence, ModelFailure> {
  const expected = evidenceOf(input.position, input.decision)
  const trusted =
    digest(input.source) === digest(expected) &&
    digest(input.position.policy) === digest(input.request.retryPolicy)
  return trusted
    ? { ok: input.source }
    : { failure: { kind: 'invalid', field: 'source', reason: 'untrusted' } }
}
