import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  ToolAskRequest,
  ToolDecision,
  ToolExecutionContext,
  ToolProcessEmitter,
} from './author-context.ts'
import type { CallFailure } from './call-failure.ts'
import type { ToolSchemaIdentity } from './definitions.ts'
import type { Adoption } from './identity.ts'

export interface ToolSegmentContext extends ToolProcessEmitter {
  readonly signal: AbortSignal
}

const origins = new WeakMap<object, ToolExecutionContext>()

/** A segment emits and stops with its call, cannot wait, and reads what was attached to the call. */
export function segmentContextOf(call: ToolExecutionContext): ToolSegmentContext {
  const segment: ToolSegmentContext = { emit: update => call.emit(update), signal: call.signal }
  origins.set(segment, call)
  return segment
}

export function callContextOf(
  context: ToolExecutionContext | ToolSegmentContext,
): ToolExecutionContext | ToolSegmentContext {
  return origins.get(context) ?? context
}

export type AuthorWait = ToolAskRequest<unknown>

export const CLOSED_RESULT_MAX_BYTES = 1024

export type AuthorSegment<S, R> =
  | Readonly<{ kind: 'completed'; value: R }>
  | Readonly<{ kind: 'suspended'; state: S; wait: AuthorWait; closedResult: string }>

export const CHECKPOINT_STATE_MAX_BYTES = 262_144

export type ToolCheckpointDeclaration = Readonly<{
  schema: ToolSchemaIdentity
  codec: Adoption
  maxBytes: number
}>

export interface CheckpointedToolExecutor<A, R, E> {
  readonly checkpoint: ToolCheckpointDeclaration
  initial(
    argumentsValue: A,
    environment: E,
    context: ToolSegmentContext,
  ): Promise<Outcome<AuthorSegment<Uint8Array, R>, CallFailure>>
  resume(
    input: Readonly<{ checkpoint: Uint8Array; response: ToolDecision<unknown> }>,
    environment: E,
    context: ToolSegmentContext,
  ): Promise<Outcome<AuthorSegment<Uint8Array, R>, CallFailure>>
}

export function authorDecision(decision: ToolDecision<JsonValue>): ToolDecision<unknown> {
  if (decision.kind !== 'answer') return decision
  return { kind: 'answer', value: JSON.parse(writeJsonText(decision.value)) as unknown }
}
