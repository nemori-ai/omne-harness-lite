import type {
  Answer,
  CallRef,
  LegRef,
  LegRefusal,
  LegView,
  LoginRef,
  Offer,
  RequestId,
  SessionId,
  TenantId,
  UpstreamCause,
} from './values.ts'

export type Unavailable = Readonly<{ kind: 'unavailable' }>
export type Refused = Readonly<{ kind: 'refused'; reason: LegRefusal | 'unreachable' }>
export type LegReply = Readonly<{ kind: 'leg'; view: LegView }>

export type OfferReply = LegReply | Refused | Unavailable
export type TakeReply = Readonly<{ kind: 'offer'; offer: Offer }> | Refused | Unavailable
export type HandshakeReply = Readonly<{ kind: 'done' }> | Refused | Unavailable
export type SubscribeReply = Readonly<{ kind: 'subscribed'; stop(): void }> | Unavailable

export type LegChange =
  | Readonly<{ kind: 'changed'; view: LegView }>
  | Readonly<{ kind: 'answer'; leg: LegRef; answer: Answer }>

export type OfferInput = Readonly<{
  tenant: TenantId
  session: SessionId
  login: LoginRef
  request: RequestId
  offer: Offer
  /** The input sources to open for this call; absent, each source's own default holds. */
  sources?: readonly string[]
}>
export type RecognizeInput = Readonly<{
  tenant: TenantId
  session: SessionId
  login: LoginRef
  request: RequestId
}>
export type CallInput = Readonly<{ leg: LegRef; tenant: TenantId; call: CallRef }>

/** Makes the front of a call: the thread that takes the offer of this leg and talks with the person. The same leg is
 * the same front, so `again` (it is not there, or not known to be) is asked again while the leg is ready. */
export type FrontPort = (
  input: Readonly<{ tenant: TenantId; session: SessionId; login: LoginRef; leg: LegRef }>,
) => Promise<
  | Readonly<{ kind: 'opened' }>
  | Readonly<{ kind: 'refused'; reason: string }>
  | Readonly<{ kind: 'again' }>
>

export interface LiveLegs {
  /** Whether a call with this session is on its way or open here: only this process can go on with it. */
  holds(tenant: TenantId, session: SessionId): boolean
  offer(input: OfferInput): Promise<OfferReply>
  recognize(input: RecognizeInput): Promise<LegReply | Unavailable>
  leave(input: Readonly<{ tenant: TenantId; leg: LegRef }>): Promise<LegReply | Unavailable>
  /** Ends the leg as lost: the side that let the device reach it went away. */
  lose(input: Readonly<{ tenant: TenantId; leg: LegRef }>): Promise<LegReply | Unavailable>
  subscribe(
    input: Readonly<{ tenant: TenantId; login: LoginRef; leg: LegRef }>,
    listener: (change: LegChange) => void,
  ): SubscribeReply
  take(input: CallInput): Promise<TakeReply>
  answer(input: CallInput & Readonly<{ answer: Answer }>): Promise<HandshakeReply>
  notOpened(input: CallInput & Readonly<{ cause: UpstreamCause }>): Promise<HandshakeReply>
  closed(input: CallInput & Readonly<{ outcome: string }>): Promise<HandshakeReply>
}
