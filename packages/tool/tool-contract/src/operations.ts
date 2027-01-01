import type { CallAccount } from '@omne-harness/call-account'
import type { ContentBlock } from '@omne-harness/content-block'
import type { StreamId, StreamObserver, StreamRef } from '@omne-harness/stream-arrival'
import type { ToolCatalog, ToolInspection } from './authoring.ts'
import type { CallOutput, ToolOutputReadRequest } from './body-reads.ts'
import type { ContentPage, DiagnosticPage, ProcessSnapshot } from './custody.ts'
import type { ToolAvailability, ToolInvokeRequest } from './definitions.ts'
import type {
  Access,
  CallAccess,
  ConsumerRef,
  DurableEvidence,
  ToolCallId,
  ToolCursor,
  ToolDeliveryId,
  ToolInstanceId,
  ToolOperationId,
  ToolResultVersion,
  ToolWaitId,
} from './identity.ts'
import type { ControlProgress, WaitRecord } from './records.ts'
import type { ToolInvocationRef, ToolOperationRef } from './reference.ts'
import type {
  Attachment,
  DeliveryState,
  ReleasedDelivery,
  OperationResolution,
  Reply,
  ResultPage,
  ToolCallContact,
  ToolFailure,
  ToolLookup,
  ToolState,
} from './results.ts'

export type ToolControl =
  | Readonly<{ kind: 'stop' }>
  | Readonly<{ kind: 'withdraw'; reach: 'all' | 'foreground-and-unadmitted' }>
  | Readonly<{
      kind: 'background'
      otherwise: 'reject' | 'withdraw' | 'stop'
      by: 'person' | 'new-input' | 'limit'
    }>
export type ControlReceipt = Readonly<{
  operation: ToolOperationId
  state: ToolState
  progress: ControlProgress
}>
/** Why a call is in the background, for whoever reads its placeholder; no decision reads it. */
export type BackgroundSource =
  | Readonly<{ kind: 'launched'; by: 'request' | 'command' }>
  | Readonly<{ kind: 'control'; operation: ToolOperationId; by: 'person' | 'new-input' }>
  | Readonly<{ kind: 'foreground-limit' | 'threshold'; afterMs: number }>
export type ForegroundReturn =
  | Readonly<{ kind: 'final'; result: ToolResultVersion }>
  | Readonly<{
      kind: 'background'
      call: ToolCallId
      source: BackgroundSource
      delivery: DeliveryState
    }>
export type ProcessBlock = Readonly<{
  index: string
  mode: 'append' | 'replace'
  state: 'open' | 'closed'
  sequence: string
  content: ContentBlock
  trim: Readonly<{ removed: string; reason: string }> | null
}>
export type ToolStreamSnapshot = Readonly<{
  state: ToolState
  process: readonly ProcessBlock[]
  foreground: ForegroundReturn | null
}>
export type ToolStreamDelta = Readonly<{ state: ToolState; blocks: readonly ProcessBlock[] }>
export type ToolStreamEnd = Readonly<{ reason: 'closed' | 'stale-instance' }>
export type ToolStreamObservation<P> = StreamObserver<
  P,
  ToolStreamSnapshot,
  ToolStreamDelta,
  ToolStreamEnd
>
export type ToolStreamSelection = Readonly<{
  state: ToolState
  current: Readonly<{
    ref: StreamRef
    instance: ToolInstanceId
    generation: string
    projection: 'tool-process-v1'
  }> | null
}>
export interface ToolStreamReferences<P> {
  current(
    input: Readonly<{ access: Access<P>; reference: ToolInvocationRef }>,
  ): Reply<ToolStreamSelection>
}
export interface ToolHandle<P> {
  readonly instance: ToolInstanceId
  readonly generation: string
  readonly stream: StreamId
  readonly observation: ToolStreamObservation<P>
}
export interface ToolDirectory<P> {
  connect(
    input: CallAccess<P>,
  ): Reply<Readonly<{ kind: 'live'; handle: ToolHandle<P> }> | Readonly<{ kind: 'no-live-route' }>>
}
export type Handoff =
  | Readonly<{ kind: 'retained'; custody: DurableEvidence }>
  | Readonly<{ kind: 'processed'; completion: DurableEvidence }>

export type { ToolInvokeRequest }

export type InvocationAccess<P> = Access<P> & Readonly<{ reference: ToolInvocationRef }>

export type ToolDefiniteFailure = Exclude<ToolFailure, { kind: 'commit-unknown' }>

export type ToolInvokeOutcome =
  | Readonly<{
      kind: 'accepted'
      reference: ToolInvocationRef
      state: ToolState
      recovered: boolean
    }>
  | Readonly<{ kind: 'commit-unknown'; reference: ToolInvocationRef }>
  | Readonly<{ kind: 'association-unknown' }>
  | Readonly<{ kind: 'rejected'; failure: ToolDefiniteFailure }>

export type ToolCommandOutcome<T> =
  | Readonly<{ kind: 'committed'; operation: ToolOperationRef; receipt: T }>
  | Readonly<{ kind: 'commit-unknown'; operation: ToolOperationRef }>
  | Readonly<{ kind: 'rejected'; failure: ToolDefiniteFailure }>

export type ToolReleaseDeliveryOutcome =
  | Readonly<{ kind: 'released'; receipt: ReleasedDelivery }>
  | Readonly<{ kind: 'commit-unknown'; operation: ToolOperationRef }>
  | Readonly<{ kind: 'rejected'; failure: ToolDefiniteFailure }>

export interface ToolInvocationQueries<P, B extends ContentBlock> {
  lookup(input: InvocationAccess<P>): Reply<ToolLookup>
  contact(input: InvocationAccess<P>): Reply<ToolCallContact>
  queryOperation(
    input: Access<P> & Readonly<{ operation: ToolOperationRef }>,
  ): Reply<OperationResolution>
  readProcess(
    input: InvocationAccess<P> & Readonly<{ at: ToolCursor | null }>,
  ): Reply<ProcessSnapshot>
  readWait(input: InvocationAccess<P> & Readonly<{ wait: ToolWaitId }>): Reply<WaitRecord>
  readDiagnostics(
    input: InvocationAccess<P> & Readonly<{ after: string | null }>,
  ): Reply<DiagnosticPage>
  readResult(
    input: InvocationAccess<P> & Readonly<{ result: ToolResultVersion; after: string | null }>,
  ): Reply<ResultPage<B>>
  account(input: InvocationAccess<P>): Reply<CallAccount>
  readOutput(input: InvocationAccess<P> & ToolOutputReadRequest): Reply<CallOutput>
}

export interface ToolInvocationCommands<P> {
  control(
    input: InvocationAccess<P> & Readonly<{ intent: ToolControl }>,
  ): Promise<ToolCommandOutcome<ControlReceipt>>
  releaseDelivery(
    input: InvocationAccess<P> &
      Readonly<{
        result: ToolResultVersion
        delivery: ToolDeliveryId
        consumer: ConsumerRef
        evidence: Handoff
      }>,
  ): Promise<ToolReleaseDeliveryOutcome>
}

export interface ToolInvocationContentReader<P> {
  read(
    input: InvocationAccess<P> &
      Readonly<{
        result: ToolResultVersion
        attachment: Attachment
        after: string | null
        maxBytes: number
      }>,
  ): Reply<ContentPage>
}

export type ForwardedCall = Readonly<{ reference: ToolInvocationRef; state: ToolState }>

export interface ToolRuntime<P, B extends ContentBlock> {
  readonly body: import('./body-reads.ts').ToolInvocationBodyReader<P>
  /** `slot` is what `placing` answered for this request when the caller recorded its intent; the call goes there. */
  invoke(
    input: Access<P> & Readonly<{ request: ToolInvokeRequest; slot?: string }>,
  ): Promise<ToolInvokeOutcome>
  /** The execution slot a call of this request is to be handed to, where this runtime has more than one; a caller
   *  records the name with its intent before it hands the call over, and hands it over there every time. */
  placing?(input: Access<P> & Readonly<{ request: ToolInvokeRequest }>): Promise<string | undefined>
  /** The calls `Tools` forwarded under a requester scope that still go on after the call that forwarded them ended. */
  forwarded?(input: Access<P> & Readonly<{ scope: string }>): Reply<readonly ForwardedCall[]>
  inspect(input: ToolInspection<P>): Reply<ToolAvailability>
  readonly queries: ToolInvocationQueries<P, B>
  readonly commands: ToolInvocationCommands<P>
  readonly instances: ToolStreamReferences<P>
  readonly observation: ToolStreamObservation<P>
  readonly content: ToolInvocationContentReader<P>
  readonly catalog: ToolCatalog<P>
}
