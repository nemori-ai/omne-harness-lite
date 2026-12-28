export type TenantId = string
export type SessionId = string
/** Who logged in on the device that gave the offer. Live only compares it. */
export type LoginRef = string
export type RequestId = string
export type CallRef = string
export type Offer = string
export type Answer = string

export type LegRef = Readonly<{ tenant: TenantId; session: SessionId; leg: string }>

/** The reason a session refusal carries when the only thing missing is a live model that can be chosen now. */
export const NO_LIVE_MODEL = 'no-live-model'

export type LegState = 'ready' | 'taken' | 'connected' | 'ended'

/** Which kind of thing kept a call from opening on the other side: all that a person can act on, never its words. */
export type UpstreamCause =
  | 'content'
  | 'credential'
  | 'quota'
  | 'throttled'
  | 'model'
  | 'upstream'
  | 'unreachable'
  | 'unknown'
export type NotOpenedCause =
  | Readonly<{ by: 'upstream'; cause: UpstreamCause }>
  | Readonly<{ by: 'session'; reason: string }>

export type EndReason =
  | Readonly<{ kind: 'left' }>
  | Readonly<{ kind: 'expired' }>
  | Readonly<{ kind: 'not-opened'; cause: NotOpenedCause }>
  | Readonly<{ kind: 'call-closed'; outcome: string }>
  | Readonly<{ kind: 'superseded'; by: LegRef }>
  | Readonly<{ kind: 'runtime-lost' }>

/** Where the input that handed a ready leg to its session is: still waiting to be taken, taken by a round, gone
 * (returned, withdrawn, the session can no longer take it), or not known now. */
export type LegInputFate = 'waiting' | 'taken' | 'gone' | 'unknown'

/** `extended` on a ready leg: its input was taken at an expiry before, and it was given one more period. */
export type Phase =
  | Readonly<{ state: 'ready'; extended?: true }>
  | Readonly<{ state: 'taken'; call: CallRef }>
  | Readonly<{ state: 'connected'; call: CallRef; answer: Answer }>
  | Readonly<{ state: 'ended'; reason: EndReason }>

export type Leg = Readonly<{
  ref: LegRef
  login: LoginRef
  request: RequestId
  offer: Offer
  phase: Phase
}>

export type LegView =
  | Readonly<{ leg: LegRef; state: 'ready' | 'taken' | 'connected' }>
  | Readonly<{ leg: LegRef; state: 'ended'; reason: EndReason }>

export type LegRefusal =
  | 'already-in-call'
  | 'connecting'
  | 'in-call'
  | 'not-ready'
  | 'already-taken'
  | 'not-taker'
  | 'peer-gone'

export function viewOf(leg: Leg): LegView {
  const { ref, phase } = leg
  return phase.state === 'ended'
    ? { leg: ref, state: 'ended', reason: phase.reason }
    : { leg: ref, state: phase.state }
}

export function sameLeg(a: LegRef, b: LegRef): boolean {
  return a.leg === b.leg && a.tenant === b.tenant && a.session === b.session
}
