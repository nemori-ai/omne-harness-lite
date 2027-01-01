import type { CallAccount } from '@omne-harness/call-account'
import type { ContentBlock, ContentReference } from '@omne-harness/content-block'
import type { JsonValue } from '@omne-harness/json-text'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  ToolDecision,
  ToolMediaOriginal,
  ToolMediaBytes,
  ToolMediaProduct,
  ToolPrimitiveFailure,
} from './author-context.ts'
import type { ToolInspection } from './authoring.ts'
import type { ToolPlannedFinal } from './materials.ts'
import type { FixedToolRequest, ToolAvailability } from './definitions.ts'
import type { ToolExecutionRef } from './execution.ts'
import type {
  Access,
  Adoption,
  CallAccess,
  ConsumerRef,
  DurableEvidence,
  Mutation,
  ToolCallId,
  ToolInstanceId,
  ToolOperationId,
  ToolWaitId,
} from './identity.ts'
import type {
  ProcessBlock,
  ToolDirectory,
  ToolHandle,
  ToolInvokeRequest,
  ToolDefiniteFailure,
  ToolRuntime,
} from './operations.ts'
import type {
  ClockSegment,
  ControlDispatch,
  ControlProgress,
  DrainState,
  ExternalOperationResolution,
  FactBatch,
  FactReceipt,
  PreparationProgress,
  PreparationRecord,
  ProgramScheduling,
  ReleaseProgress,
  ReleaseRecord,
  ResponseProgress,
  ResponseRecord,
  StartPermit,
  SuspensionProgress,
  SuspensionRecord,
  ToolRecoveryBinding,
  WaitIntent,
} from './records.ts'
import type { Reply } from './results.ts'

export type DecisionValue = ToolDecision<JsonValue>
/** Stores a product and holds it for the given holder in one step, or holds one media already keeps. */
export interface ToolMediaStore<P> {
  put(
    input: Access<P> &
      Readonly<{
        holder: ConsumerRef
        mediaType: string
        bytes: ToolMediaBytes
        declaredBytes?: number
      }>,
  ): Promise<Outcome<ToolMediaProduct, ToolPrimitiveFailure>>
  /** Another tenant's reference, one being deleted and none are refused alike. */
  hold(
    input: Access<P> & Readonly<{ holder: ConsumerRef; ref: ContentReference }>,
  ): Promise<Outcome<ToolMediaProduct, ToolPrimitiveFailure>>
  /** Another tenant's reference, one being deleted and none are refused alike. */
  read(
    input: Access<P> & Readonly<{ ref: ContentReference }>,
  ): Promise<Outcome<ToolMediaOriginal, ToolPrimitiveFailure>>
}
export interface ToolDecisionBridge<P> {
  inspectOperation(input: Mutation<P>): Reply<ExternalOperationResolution>
  ensure(
    input: Mutation<P> & Readonly<{ wait: ToolWaitId; request: DurableEvidence }>,
  ): Reply<DurableEvidence>
  inspect(
    input: CallAccess<P> & Readonly<{ wait: ToolWaitId }>,
  ): Reply<Readonly<{ registration: DurableEvidence; decision: DurableEvidence | null }>>
  invalidate(
    input: Mutation<P> &
      Readonly<{ wait: ToolWaitId; terminal: DurableEvidence; cause: 'cancelled' | 'terminal' }>,
  ): Reply<DurableEvidence>
  resolve(
    input: CallAccess<P> &
      Readonly<{
        wait: ToolWaitId
        decision: DurableEvidence
      }>,
  ): Reply<DecisionValue>
}
export type ToolExecutionFact =
  | Readonly<{ kind: 'process'; blocks: readonly ProcessBlock[] }>
  | Readonly<{ kind: 'wait'; value: WaitIntent; request: string }>
  | Readonly<{
      kind: 'continued'
      wait: ToolWaitId
      response: ToolOperationId
      timing: DurableEvidence
    }>
  | Readonly<{ kind: 'program-scheduling'; value: ProgramScheduling }>
  | Readonly<{ kind: 'account'; event: string; value: CallAccount }>
  | ToolPlannedFinal
export interface ToolLiveExecution {
  facts(input: Readonly<{ after: string | null; signal: AbortSignal }>): AsyncIterable<FactBatch>
  acknowledge(input: FactReceipt): Reply<DurableEvidence>
  stop(input: ControlDispatch): Reply<ControlProgress>
  inspectControl(input: ControlDispatch): Reply<ControlProgress>
  answer(input: ResponseRecord): Reply<ResponseProgress>
  inspectAnswer(input: ResponseRecord): Reply<ResponseProgress>
}
export type ToolStartRecord = Readonly<{
  operation: ToolOperationId
  executor: Adoption
  execution: ToolExecutionRef
}> &
  (Readonly<{ kind: 'start' }> | Readonly<{ kind: 'resume'; checkpoint: DurableEvidence }>)
export type ToolStartLookup =
  | Readonly<{ kind: 'not-started'; exclusion: DurableEvidence }>
  | Readonly<{ kind: 'unknown'; diagnostic: string }>
  | Readonly<{ kind: 'live'; execution: ToolLiveExecution }>
  | Readonly<{
      kind: 'settled'
      source: DurableEvidence
      event: string
      fact: Extract<ToolExecutionFact, { kind: 'final' }>
    }>
  | Readonly<{ kind: 'lost'; continuity: DurableEvidence }>
export type ToolExecutorBinding<P, E> =
  | Readonly<{
      kind: 'live-only'
      start(
        input: CallAccess<P> &
          Readonly<{
            start: Extract<ToolStartRecord, { kind: 'start' }>
            permit: StartPermit
            request: FixedToolRequest
          }>,
        environment: E,
      ): Reply<ToolLiveExecution>
      inspectStart(
        input: CallAccess<P> & Readonly<{ start: ToolStartRecord }>,
      ): Reply<ToolStartLookup>
    }>
  | Readonly<{
      kind: 'checkpointed'
      checkpointSchema: Adoption
      start(
        input: CallAccess<P> &
          Readonly<{
            start: Extract<ToolStartRecord, { kind: 'start' }>
            permit: StartPermit
            request: FixedToolRequest
          }>,
        environment: E,
      ): Reply<ToolLiveExecution>
      inspectStart(
        input: CallAccess<P> & Readonly<{ start: ToolStartRecord }>,
      ): Reply<ToolStartLookup>
      suspend(input: SuspensionRecord): Reply<SuspensionProgress>
      inspectSuspension(input: SuspensionRecord): Reply<SuspensionProgress>
      resume(
        input: CallAccess<P> &
          Readonly<{
            start: Extract<ToolStartRecord, { kind: 'resume' }>
            permit: StartPermit
            request: FixedToolRequest
            state: string
            response: ResponseRecord
          }>,
        environment: E,
      ): Reply<ToolLiveExecution>
    }>
export interface PreparedEnvironment<E> {
  readonly value: E
  readonly evidence: DurableEvidence
  readonly preparation: PreparationRecord
}
export interface ToolEnvironment<P, E> {
  readonly adoption: Adoption
  prepare(
    input: CallAccess<P> & Readonly<{ preparation: PreparationRecord; request: FixedToolRequest }>,
  ): Reply<PreparationProgress<E>>
  inspectPreparation(
    input: CallAccess<P> & Readonly<{ preparation: PreparationRecord; request: FixedToolRequest }>,
  ): Reply<PreparationProgress<E>>
  release(input: CallAccess<P> & Readonly<{ release: ReleaseRecord }>): Reply<ReleaseProgress>
  inspectRelease(
    input: CallAccess<P> & Readonly<{ release: ReleaseRecord }>,
  ): Reply<ReleaseProgress>
}
export interface ToolBindings<P, E> {
  inspect(input: ToolInspection<P>): Reply<ToolAvailability>
  /** `isResuming`: the call waited, so an author may take it up whose tool changed around the command it asked for. */
  resolve(
    input: CallAccess<P> & Readonly<{ request: FixedToolRequest; isResuming?: true }>,
  ): Reply<ToolExecutorBinding<P, E>>
  recover(input: CallAccess<P> & Readonly<{ start: ToolStartRecord }>): Reply<ToolRecoveryBinding>
  /** Nothing of the call runs or will be asked of its author: what this process holds for it goes. */
  forget(input: Readonly<{ tenant: TenantId; call: ToolCallId }>): void
}
export interface ToolInstanceHost<P> {
  install(driver: ToolDriver<P>): Readonly<{ release(): Promise<void> }>
  schedule(
    input: Readonly<{ tenant: TenantId; call: ToolCallId }>,
  ): Reply<Readonly<{ queued: true }>>
  publish(
    input: ToolExecutionRef,
    handle: ToolHandle<P>,
  ): Reply<Readonly<{ execution: ToolExecutionRef; registration: string }>>
  withdraw(
    input: Readonly<{ execution: ToolExecutionRef; registration: string }>,
  ): Reply<Readonly<{ removed: boolean }>>
  readonly directory: ToolDirectory<P>
}
export interface ToolOperationIdentities {
  newOperation(): Reply<ToolOperationId>
}
export interface ToolInstanceIdentities {
  newInstance(): Reply<ToolInstanceId>
}
export type ToolInvocationSourceOutcome =
  | Readonly<{
      kind: 'bound'
      call: ToolCallId
      admission: ToolOperationId
      request: FixedToolRequest
      recovered: boolean
    }>
  | Readonly<{ kind: 'issuance-unknown'; call: ToolCallId; admission: ToolOperationId }>
  | Readonly<{ kind: 'association-unknown' }>
  | Readonly<{ kind: 'rejected'; failure: ToolDefiniteFailure }>

export interface ToolInvocationSourceIssuer<P> {
  resolve(
    input: Access<P> &
      Readonly<{
        request: ToolInvokeRequest
        refusal?: (request: Omit<FixedToolRequest, 'invocation'>) => ToolDefiniteFailure | null
      }>,
  ): Promise<ToolInvocationSourceOutcome>
}
export interface ToolDriver<P> {
  run(
    input: CallAccess<P> & Readonly<{ instance: ToolInstanceId; signal: AbortSignal }>,
  ): Promise<void>
}
export interface ToolClock {
  now(): string
  begin(
    input: Readonly<{ operation: ToolOperationId; execution: ToolExecutionRef }>,
  ): Reply<ClockSegment>
  elapsed(
    evidence: DurableEvidence,
  ): Reply<Readonly<{ milliseconds: string; evidence: DurableEvidence }>>
  waitUntil(instant: string, signal: AbortSignal): Promise<'elapsed' | 'cancelled'>
}
export interface ToolProvider<P, B extends ContentBlock> {
  readonly runtime: ToolRuntime<P, B>
  recover(input: Access<P>): Reply<Readonly<{ scheduled: string }>>
  quiesce(): Reply<Readonly<{ pending: string; running: string }>>
  inspectDrain(input: Access<P>): Reply<DrainState>
  handover(
    input: Access<P> &
      Readonly<{
        operation: ToolOperationId
        successor: DurableEvidence
        inventory: DurableEvidence
      }>,
  ): Reply<DurableEvidence>
}
