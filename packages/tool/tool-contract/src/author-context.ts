import type { ContentBlock, ContentReference, MediaFacts } from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import type { Outcome } from '@omne-harness/operation-result'
import type { SchemaIssue } from '@omne-harness/schema-provider'
import type { ToolSchemaIdentity, ToolValueSchema } from './definitions.ts'
import type {
  Adoption,
  CallAccess,
  DurableEvidence,
  ToolOperationId,
  ToolWaitId,
} from './identity.ts'
import type { Reply } from './results.ts'
import type { ToolBodyWriter } from './body-writer.ts'

export type ToolProcessUpdate =
  | Readonly<{ kind: 'append-text'; index: string; text: string; close: boolean }>
  | Readonly<{ kind: 'replace'; index: string; content: ContentBlock; close: boolean }>
export type ToolEmitReceipt = Readonly<{ sequence: string }> &
  (Readonly<{ kind: 'local' }> | Readonly<{ kind: 'retained'; evidence: DurableEvidence }>)
export type ToolPrimitiveFailure = Readonly<{ reason: string }> &
  (
    | Readonly<{
        kind:
          | 'invalid'
          | 'unsupported'
          | 'capacity'
          | 'too-large'
          | 'busy'
          | 'conflict'
          | 'closed'
          | 'cancelled'
      }>
    | Readonly<{ kind: 'unavailable' | 'unknown'; operation: string }>
  )
export type ToolMediaProduct = Readonly<{ ref: ContentReference; facts: MediaFacts }>
export type ToolMediaOriginal = Readonly<{ mediaType: string; bytes: Uint8Array }>
/** Where an author hands over a product for the model to perceive; the host names the holder. */
export interface ToolMediaSink {
  put(
    input: Readonly<{ mediaType: string; bytes: Uint8Array }>,
  ): Promise<Outcome<ToolMediaProduct, ToolPrimitiveFailure>>
  /** Makes this call hold a product another owner already stored, instead of handing its bytes again. */
  hold(
    input: Readonly<{ ref: ContentReference }>,
  ): Promise<Outcome<ToolMediaProduct, ToolPrimitiveFailure>>
  /** The original bytes of a medium this tenant keeps, for the author to write where it was asked. */
  read(
    input: Readonly<{ ref: ContentReference }>,
  ): Promise<Outcome<ToolMediaOriginal, ToolPrimitiveFailure>>
}
/** One interval of a video as an author asks for it; what it leaves out the reader fills in. */
export type ToolMediaFragment = Readonly<{
  startSeconds: number
  endSeconds: number
  modalities?: readonly string[]
  frames?: Readonly<{
    fps: number
    size?: Readonly<{ width: number; height: number }>
    crop?: Readonly<{ x: number; y: number; width: number; height: number }>
  }>
}>
export type ToolMediaReadRefusal = Readonly<{
  status: 'rejected' | 'unavailable' | 'cancelled'
  reason: string
  detail: string
}>
/** Where an author reads a video this tenant keeps: its description, or one interval of it as media slices this call holds. */
export interface ToolMediaReader {
  describe(
    input: Readonly<{ ref: ContentReference }>,
    signal?: AbortSignal,
  ): Promise<Outcome<readonly ContentBlock[], ToolMediaReadRefusal>>
  read(
    input: Readonly<{ ref: ContentReference; fragment: ToolMediaFragment }>,
    signal?: AbortSignal,
  ): Promise<Outcome<readonly ContentBlock[], ToolMediaReadRefusal>>
}
declare const toolWaitContract: unique symbol
export type ToolWaitProtocolDefinition<A, K extends 'ask' | 'resource'> = Readonly<{
  kind: K
  adoption: Adoption
  request: ToolValueSchema<unknown>
  response: ToolValueSchema<A>
  expiry: K extends 'ask' ? 'forbidden' : 'forbidden' | 'supported'
  /** Whether a call already in the background may wait on it; absent is `never`. Only an `ask` declares `waits`. */
  background?: 'waits' | 'never'
}>
export type ToolWaitContract<A, K extends 'ask' | 'resource'> = ToolWaitProtocolDefinition<A, K> &
  Readonly<{ [toolWaitContract]: true }>
export type ToolDecision<A> =
  | Readonly<{ kind: 'answer'; value: A }>
  | Readonly<{ kind: 'no-answer' }>
  | Readonly<{ kind: 'declined' }>
export type ToolAskRequest<A = JsonValue> = Readonly<{
  kind: 'ask'
  key: string
  contract: ToolWaitContract<A, 'ask'>
  request: JsonValue
}>
export type ToolResourceWaitRequest<A = JsonValue> = Readonly<{
  kind: 'resource'
  key: string
  contract: ToolWaitContract<A, 'resource'>
  request: JsonValue
  deadline: string | null
}>
export type ToolResourceReply<A = JsonValue> =
  | Readonly<{ kind: 'response'; value: A }>
  | Readonly<{ kind: 'expired' }>
export interface ToolProcessEmitter {
  emit(update: ToolProcessUpdate): Promise<Outcome<ToolEmitReceipt, ToolPrimitiveFailure>>
}
export interface ToolWaiter {
  wait<A>(request: ToolAskRequest<A>): Promise<Outcome<ToolDecision<A>, ToolPrimitiveFailure>>
  wait<A>(
    request: ToolResourceWaitRequest<A>,
  ): Promise<Outcome<ToolResourceReply<A>, ToolPrimitiveFailure>>
}
export interface ToolExecutionContext extends ToolProcessEmitter, ToolWaiter {
  readonly mode: 'independent' | 'managed'
  readonly signal: AbortSignal
  readonly body: ToolBodyWriter
}
export type ToolAuthorLimits = Readonly<{
  authorBufferBytes: number
  authorBufferItems: number
  authorWaitHistoryBytes: number
  authorWaitHistoryItems: number
}>
export interface ToolExecutionScope {
  readonly context: ToolExecutionContext
  readonly limits: ToolAuthorLimits
  finish(exit: 'returned' | 'failed'): Promise<Outcome<void, ToolPrimitiveFailure>>
}
export type ToolWaitSchemaSnapshot = Readonly<{
  contract: Adoption
  request: ToolSchemaIdentity
  response: ToolSchemaIdentity
  requestMaxBytes: number
  responseMaxBytes: number
  expiry: 'forbidden' | 'supported'
  /** The contract's `background` as the wait was opened; absent is `never`. */
  background?: 'waits' | 'never'
  source: DurableEvidence
}>
export type ToolResponseCandidate =
  | Readonly<{ kind: 'answer' | 'resource'; value: JsonValue }>
  | Readonly<{ kind: 'no-answer' | 'declined' }>
export type ToolWaitValidation =
  | Readonly<{ kind: 'valid'; candidate: ToolResponseCandidate; qualification: DurableEvidence }>
  | Readonly<{ kind: 'invalid'; issues: readonly SchemaIssue[] }>
  | Readonly<{ kind: 'denied' | 'stale' | 'conflict'; reason: string }>
export interface ToolWaitResponseValidator<P> {
  validate(
    input: CallAccess<P> &
      Readonly<{
        wait: ToolWaitId
        submission: ToolOperationId
        source: DurableEvidence
        candidate: ToolResponseCandidate
      }>,
  ): Reply<ToolWaitValidation>
}

export interface ToolProcessReceiver {
  receive(
    input: Readonly<{ sequence: string; update: ToolProcessUpdate }>,
  ): Promise<Outcome<void, ToolPrimitiveFailure>>
}

export type IndependentToolScopeInput = Readonly<{
  limits: ToolAuthorLimits
  signal: AbortSignal
  process: ToolProcessReceiver | null
  waits: ToolWaiter | null
}>
