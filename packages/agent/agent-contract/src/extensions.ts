import type { JsonValue } from '@omne-harness/json-text'
import type { Message } from '@omne-harness/message'
import type * as M from '@omne-harness/model-contract'
import type {
  ActionId,
  Adoption,
  AgentExecutionId,
  AgentInstant,
  CardRoundId,
  DurableEvidence,
  PassageId,
  UtcInstantText,
} from './identity.ts'
import type { AgentPoint, LoopData } from './loop-record.ts'
import type { CardAnswer, CardRemark, Subject } from './passages.ts'

/** A point a loop definition declares, written <loop>.<point>. */
export type LoopPointPosition = `${string}.${string}`
export type ExtensionPosition = AgentPoint | LoopPointPosition
export type Dimension =
  | Readonly<{ ending: 'complete_reply' | 'failure' }>
  | Readonly<{ scope: 'each' | 'batch' }>
export const POWERS = ['observe', 'rewrite', 'veto'] as const
export type Power = (typeof POWERS)[number]
export type ErrorPolicy = 'ignore' | 'record' | 'treat_as_veto'
export type UnavailabilityPolicy = 'skip' | 'veto'
export type ExtensionImplementationDeclaration =
  | Readonly<{ kind: 'builtin'; builtinName: string }>
  | Readonly<{ kind: 'command'; interpreter: string; entry: string; timeout: string }>
export type NeedDeclaration = Readonly<{ name: string; schema: Adoption; required: boolean }>
export type LoopExtensionDeclaration<Where extends ExtensionPosition = AgentPoint> = Readonly<{
  name: string
  position: Where
  dimension?: Dimension
  power: Power
  needs?: readonly [NeedDeclaration, ...NeedDeclaration[]]
  implementation: ExtensionImplementationDeclaration
  onError?: ErrorPolicy
  unavailability?: UnavailabilityPolicy
}>
export const ACTION_ADMISSION_DECLARATION: LoopExtensionDeclaration = Object.freeze({
  name: 'action_admission',
  position: 'before_action',
  power: 'veto',
  implementation: Object.freeze({ kind: 'builtin', builtinName: 'action_admission' }),
})
export const ACTION_ADMISSION_IMPLEMENTATION: Adoption = Object.freeze({
  owner: 'agent',
  name: 'action-admission',
  revision: '1',
  digest: 'agent:action-admission/1',
})

/** One action a trusted member has Agent do for it, under the admission the model's own would have. `key`: how the member knows it again. `judge`: only whether it may be done is asked. `withinMs`: once it runs that long it is taken back. */
export type MemberAct = Readonly<{
  key: string
  use: 'run' | 'judge'
  tool: string
  arguments: LoopData
  withinMs?: number
}>
export type MemberActEnd =
  | Readonly<{ kind: 'allowed' }>
  | Readonly<{ kind: 'denied'; reason: string }>
  /** `brief`: the one line it was summed up in. `refused`: the tool answered that it could not do it. */
  | Readonly<{
      kind: 'ran'
      ok: boolean
      text: string
      data: LoopData
      brief: string | null
      refused?: true
      withdrawn?: true
    }>
  /** Allowed, and no result will come: the tool did not take it, or what it gave cannot be read. */
  | Readonly<{ kind: 'no-result'; reason: string }>
export type MemberActed = Readonly<{ act: MemberAct; end: MemberActEnd }>

export type ExtensionInput = Readonly<{
  position: AgentPoint
  dimension?: Dimension
  subject: Subject
  earlier: readonly Conclusion[]
  execution: AgentExecutionId
  passage: PassageId
  /** What was done for this member on this passage, in the order it asked; it is asked again once all are. */
  acted?: readonly MemberActed[]
}>

/** The object a loop hands a point it declares. */
export type LoopPointObject = Readonly<{ [key: string]: unknown }>
export type LoopPointOutput =
  | Readonly<{ kind: 'observed' }>
  | Extract<ExtensionOutput, { kind: 'inject' }>
  | Readonly<{ kind: 'rewrite'; subject: LoopPointObject }>
  | Readonly<{ kind: 'veto'; reason: string }>
/** What a member at a loop point concluded; `error` says why it is not the member's own output. */
export type LoopPointConclusion = Readonly<{
  passage: PassageId
  extension: string
  implementation: Adoption
  output: LoopPointOutput
  error?: string
}>
/** What a member at a loop point is given: the object as the members before it left it, and what they concluded. */
export type LoopPointInput = Readonly<{
  position: LoopPointPosition
  subject: LoopPointObject
  earlier: readonly LoopPointConclusion[]
  execution: AgentExecutionId
  passage: PassageId
}>

export type ExtensionOutput =
  | Readonly<{ kind: 'observed' }>
  | Readonly<{ kind: 'inject'; message: Message & Readonly<{ role: 'system_reminder' }> }>
  | Readonly<{ kind: 'rewrite'; subject: Subject }>
  | Readonly<{ kind: 'select_model'; route: string; reason?: string }>
  | Readonly<{ kind: 'veto'; reason: string }>
  | Readonly<{ kind: 'stop'; terminal?: 'cancelled' | 'failed'; reason: string }>
  | Readonly<{
      kind: 'retry'
      plan: Readonly<{ supplier: M.Supplier; notBefore: UtcInstantText | null; basis: Adoption }>
    }>
  | Readonly<{ kind: 'ask'; card: DecisionCardDraft }>
export type DecisionCardDraft = Readonly<{
  explanation: string
  options: readonly [CardOption, ...CardOption[]]
  about: Readonly<{ position: ExtensionPosition; action?: ActionId }>
  proposedRewrite?: Readonly<{ option: CardOption['id']; effectiveArguments: string }>
  /** Filled by the card's issuer under the human-intervention card contract; the Agent does not read it. */
  detail?: JsonValue
}>
export type CardOption = Readonly<{ id: string; label: string; effect?: JsonValue }>

export type ActionIdentity =
  | Readonly<{ position: 'before_action'; action: ActionId; call?: never }>
  | Readonly<{
      position: 'after_action'
      dimension: Readonly<{ scope: 'each' }>
      action: ActionId
      call?: never
    }>
  | Readonly<{
      position: 'after_action'
      dimension: Readonly<{ scope: 'batch' }>
      action?: never
      call?: never
    }>
  | Readonly<{
      position: 'after_model_call'
      dimension: Readonly<{ ending: 'complete_reply' }>
      action?: never
      call?: never
    }>
  | Readonly<{
      position: 'after_model_call'
      dimension: Readonly<{ ending: 'failure' }>
      action?: never
      call: M.ModelCallId
    }>
  | Readonly<{
      position: Exclude<AgentPoint, 'before_action' | 'after_action' | 'after_model_call'>
      action?: never
      call?: never
    }>
export type Conclusion = ActionIdentity &
  Readonly<{
    passage: PassageId
    extension: string
    implementation: Adoption
    power: Power
    at: AgentInstant
  }> &
  (
    | Readonly<{
        output: ExtensionOutput
        skipped?: never
        error?: never
        unavailability?: never
      }>
    | Readonly<{
        skipped: 'unavailable'
        unavailability: UnavailabilityPolicy | 'fallback'
        output?: never
        error?: never
      }>
    | Readonly<{
        skipped: 'errored'
        error: string
        output: Extract<ExtensionOutput, { kind: 'observed' | 'veto' }>
        unavailability?: never
      }>
  )

export type ExtensionInvocationMode =
  | Readonly<{ kind: 'fresh' }>
  | Readonly<{ kind: 'replay'; binding: ExtensionReplayBinding }>
export type ExtensionReplayBinding = Readonly<{
  passage: PassageId
  rounds: readonly Readonly<{
    round: CardRoundId
    cards: readonly Readonly<{
      identity: string
      card: DurableEvidence
      response: Readonly<{ evidence: DurableEvidence; answer: CardAnswer | CardRemark }> | null
    }>[]
  }>[]
  control: 'valid' | 'replayInconsistent' | 'unavailable'
}>
export type InvocationUnresolved = Readonly<{
  kind: 'invocationUnresolved'
  start: Readonly<{ kind: 'unknown' }> | Readonly<{ kind: 'started'; evidence: DurableEvidence }>
  recovery: DurableEvidence
}>
export type ExtensionInvocationResult =
  | Readonly<{ kind: 'output'; value: unknown }>
  | Readonly<{
      kind: 'errored'
      error: string
      classification?: 'ordinary' | 'nonzero_exit' | 'timeout' | 'bad_output'
    }>
  | Readonly<{ kind: 'notStartedUnavailable' }>
  | Readonly<{ kind: 'replayInconsistent' }>
  | Readonly<{ kind: 'controlUnavailable' }>
  /** Only of a trusted system member before the end: this is to be done before it concludes. */
  | Readonly<{ kind: 'act'; act: MemberAct }>
  | InvocationUnresolved
export interface LoopExtensionImplementation {
  readonly implementation: Adoption
  invoke(
    input: ExtensionInput | LoopPointInput,
    signal: AbortSignal,
    mode: ExtensionInvocationMode,
  ): Promise<ExtensionInvocationResult>
}
