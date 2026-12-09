import {
  viewOf,
  type Answer,
  type CallRef,
  type EndReason,
  type Leg,
  type LegRef,
  type LegRefusal,
  type LegInputFate,
  type LegView,
  type LoginRef,
  type Offer,
  type RequestId,
  type UpstreamCause,
} from './values.ts'

export type OfferOperation = Readonly<{
  op: 'offer'
  login: LoginRef
  request: RequestId
  offer: Offer
  fresh: LegRef
}>

export type LegOperation =
  | OfferOperation
  | Readonly<{ op: 'leave' }>
  | Readonly<{ op: 'take'; call: CallRef }>
  | Readonly<{ op: 'answer'; call: CallRef; answer: Answer }>
  | Readonly<{ op: 'not-opened'; call: CallRef; cause: UpstreamCause }>
  | Readonly<{ op: 'call-closed'; call: CallRef; outcome: string }>
  | Readonly<{ op: 'expire'; fate: LegInputFate }>
  | Readonly<{ op: 'session-refused'; reason: string }>
  | Readonly<{ op: 'runtime-lost' }>

export type LegEffect =
  | Readonly<{ effect: 'deliver-input'; leg: LegRef; login: LoginRef }>
  | Readonly<{ effect: 'arm-expiry'; leg: LegRef }>
  | Readonly<{ effect: 'cancel-expiry'; leg: LegRef }>
  | Readonly<{ effect: 'push-answer'; leg: LegRef; login: LoginRef; answer: Answer }>
  | Readonly<{ effect: 'announce'; view: LegView }>

export type LegDecision =
  | Readonly<{ kind: 'execute'; legs: readonly Leg[]; effects: readonly LegEffect[] }>
  | Readonly<{ kind: 'refuse'; reason: LegRefusal }>
  | Readonly<{ kind: 'idempotent'; leg: Leg }>
  | Readonly<{ kind: 'unreachable'; invariant: string }>

const refuse = (reason: LegRefusal): LegDecision => ({ kind: 'refuse', reason })
const same = (leg: Leg): LegDecision => ({ kind: 'idempotent', leg })
const unreachable = (invariant: string): LegDecision => ({ kind: 'unreachable', invariant })
const LV2 = 'LV-2: only the call that took the offer answers, fails or closes it'
const NO_TIMER = 'the expiry is cancelled when the offer is taken'
const NO_TURN = 'a session that did not accept the input opens no turn to take the offer'

function end(leg: Leg, reason: EndReason, cancel: boolean): LegDecision {
  const ended: Leg = { ...leg, phase: { state: 'ended', reason } }
  const effects: LegEffect[] = cancel ? [{ effect: 'cancel-expiry', leg: leg.ref }] : []
  effects.push({ effect: 'announce', view: viewOf(ended) })
  return { kind: 'execute', legs: [ended], effects }
}

const readyLeg = ({ fresh, login, request, offer }: OfferOperation): Leg => ({
  ref: fresh,
  login,
  request,
  offer,
  phase: { state: 'ready' },
})

/** The first leg of a session, or the next one after the last has ended. */
export function openLeg(operation: OfferOperation): LegDecision {
  const { fresh, login } = operation
  return {
    kind: 'execute',
    legs: [readyLeg(operation)],
    effects: [
      { effect: 'arm-expiry', leg: fresh },
      { effect: 'deliver-input', leg: fresh, login },
    ],
  }
}

function offerTo(leg: Leg, operation: OfferOperation): LegDecision {
  const { state } = leg.phase
  if (operation.login === leg.login && operation.request === leg.request) return same(leg)
  if (state === 'ended') return openLeg(operation)
  if (operation.login !== leg.login) return refuse('already-in-call')
  if (state === 'taken') return refuse('connecting')
  if (state === 'connected') return refuse('in-call')
  const by = operation.fresh
  const old: Leg = { ...leg, phase: { state: 'ended', reason: { kind: 'superseded', by } } }
  return {
    kind: 'execute',
    legs: [old, readyLeg(operation)],
    effects: [
      { effect: 'cancel-expiry', leg: leg.ref },
      { effect: 'announce', view: viewOf(old) },
      { effect: 'arm-expiry', leg: by },
    ],
  }
}

/** A ready leg is not unclaimed while its input still waits for a round; once a round took it, the call has one
 * more period to come. Gone, or not known, it expires. */
function expire(
  leg: Leg,
  phase: Extract<Leg['phase'], { state: 'ready' }>,
  fate: LegInputFate,
): LegDecision {
  const wait = (next: Leg): LegDecision => ({
    kind: 'execute',
    legs: [next],
    effects: [{ effect: 'arm-expiry', leg: leg.ref }],
  })
  if (fate === 'waiting') return wait(leg)
  if (fate === 'taken' && phase.extended !== true)
    return wait({ ...leg, phase: { state: 'ready', extended: true } })
  return end(leg, { kind: 'expired' }, false)
}

/** What one operation does to one leg: every state by every operation has an answer. */
export function decide(leg: Leg, operation: LegOperation): LegDecision {
  const { phase } = leg
  if (operation.op === 'offer') return offerTo(leg, operation)
  if (phase.state === 'ended') {
    if (operation.op === 'take') return refuse('not-ready')
    if (operation.op === 'answer') return refuse('peer-gone')
    return same(leg)
  }
  switch (operation.op) {
    case 'leave':
      return end(leg, { kind: 'left' }, phase.state === 'ready')
    case 'runtime-lost':
      return end(leg, { kind: 'runtime-lost' }, phase.state === 'ready')
    case 'expire':
      return phase.state === 'ready' ? expire(leg, phase, operation.fate) : unreachable(NO_TIMER)
    case 'session-refused':
      return phase.state === 'ready'
        ? end(leg, { kind: 'not-opened', cause: { by: 'session', reason: operation.reason } }, true)
        : unreachable(NO_TURN)
    case 'take':
      if (phase.state !== 'ready')
        return phase.call === operation.call ? same(leg) : refuse('already-taken')
      return {
        kind: 'execute',
        legs: [{ ...leg, phase: { state: 'taken', call: operation.call } }],
        effects: [
          { effect: 'cancel-expiry', leg: leg.ref },
          { effect: 'announce', view: { leg: leg.ref, state: 'taken' } },
        ],
      }
  }
  if (phase.state === 'ready') return unreachable(LV2)
  if (phase.call !== operation.call) return refuse('not-taker')
  switch (operation.op) {
    case 'answer':
      if (phase.state === 'connected') return same(leg)
      return {
        kind: 'execute',
        legs: [
          { ...leg, phase: { state: 'connected', call: phase.call, answer: operation.answer } },
        ],
        effects: [
          { effect: 'push-answer', leg: leg.ref, login: leg.login, answer: operation.answer },
          { effect: 'announce', view: { leg: leg.ref, state: 'connected' } },
        ],
      }
    case 'not-opened':
      if (phase.state === 'connected')
        return unreachable('an answer was handed over: the call opened')
      return end(
        leg,
        { kind: 'not-opened', cause: { by: 'upstream', cause: operation.cause } },
        false,
      )
    case 'call-closed':
      return end(leg, { kind: 'call-closed', outcome: operation.outcome }, false)
  }
}

/** Follows a leg that was superseded to the one that took its place, while that one is still known. */
export function follow(leg: Leg, find: (ref: LegRef) => Leg | undefined): Leg {
  let at = leg
  const seen = new Set<string>()
  while (
    at.phase.state === 'ended' &&
    at.phase.reason.kind === 'superseded' &&
    !seen.has(at.ref.leg)
  ) {
    seen.add(at.ref.leg)
    const next = find(at.phase.reason.by)
    if (next === undefined) return at
    at = next
  }
  return at
}
