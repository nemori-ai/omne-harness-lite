import type { Outcome } from '@omne-harness/operation-result'
import type { TenantId } from '@omne-harness/legal-identity'
import type { ContentReference, MediaFacts } from '@omne-harness/content-block'
import type { MessageId } from '@omne-harness/message'
import type {
  Access,
  Adoption,
  ActorRef,
  Admit,
  CallAccess,
  ConsumerRef,
  DispatchId,
  FixedModelRequest,
  FixedRequestHead,
  ModelCallId,
  ModelInstanceId,
  ModelOperationId,
  Mutation,
  ReadId,
  ResultVersion,
  Revision,
  Supplier,
  ToolDeclaration,
} from './root.ts'
import type {
  LiveCommand,
  LiveCommandOutcome,
  LiveEvent,
  LiveNotOpened,
  MediaFrame,
} from './live-call.ts'
import type { ContinuedCall, WirePrefix, WireRecord } from './cache-account.ts'
import type {
  AbandonInput,
  AbandonReceipt,
  AccountClosure,
  AckInput,
  AckReceipt,
  Admission,
  CallState,
  ControlState,
  CustodyState,
  DurableEvidence,
  ModelFailure,
  ModelBlock,
  ModelFault,
  Lookup,
  Reply,
  Settlement,
  Termination,
} from './result.ts'
import type {
  ConnectRetryReason,
  DispatchRecord,
  GrowingContent,
  LiveRoute,
  ModelHandle,
  ModelRuntime,
  ReadState,
  ReadStart,
  Snapshot,
} from './call-surface.ts'
import type { CallAccount } from '@omne-harness/call-account'
import type { GenerationMediaOutput, MediaMeasurementFact, ReplayOmission } from './profile.ts'

export type TransportFailure = Extract<
  ModelFailure,
  { kind: 'denied' | 'invalid' | 'unsupported' | 'unavailable' }
>
export interface ModelToolPayloadAdapter<TPayload> {
  convertToModelPayload(declaration: ToolDeclaration): Outcome<TPayload, TransportFailure>
}
export type ModelMediaLimits = Readonly<{
  mediaTypes: readonly string[]
  maxBytes: number
  image: Readonly<{ maxWidth: number; maxHeight: number }> | null
  fewestBytes?: true
}>
export type ModelMedia = Readonly<{
  mediaType: string
  bytes: Uint8Array
  measurement: MediaMeasurementFact
}>
export type ModelMediaFailure =
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'material-unavailable' }>
  | Readonly<{ kind: 'too-large' }>
export interface ModelMediaSource<P> {
  open(
    input: Access<P> & Readonly<{ reference: ContentReference; limits: ModelMediaLimits }>,
    signal: AbortSignal,
  ): Promise<Outcome<ModelMedia, ModelMediaFailure>>
}
export type ProductStoreFailure =
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'refused'; reason: 'too-large' | 'media-type' | 'storage-budget' }>
export interface ModelProductStore<P> {
  store(
    input: Access<P> &
      Readonly<{
        call: ModelCallId
        holder: ConsumerRef
        mediaType: string
        bytes: AsyncIterable<Uint8Array>
      }>,
    signal: AbortSignal,
  ): Promise<Outcome<Readonly<{ ref: ContentReference; facts: MediaFacts }>, ProductStoreFailure>>
}
export type MediaRefusal = Readonly<{ kind: 'media'; reference: ContentReference }> &
  (
    | Readonly<{ reason: 'material-unavailable' }>
    | Readonly<{ reason: 'not-taken' }>
    | Readonly<{ reason: 'type' | 'over-limit' | 'unfit'; limit: string }>
  )
export type RequestRefusal = Readonly<{
  kind: 'over-limit'
  metric: 'request-bytes'
  limit: string
  actual: string
}>
export type MaterializeFailure = TransportFailure | MediaRefusal | RequestRefusal
export type CallAccountReport = Omit<CallAccount, 'subject' | 'receipt'>
export type ProviderDiagnostic =
  | Readonly<{
      kind: 'replay-omitted'
      message: MessageId
      scope: string
      format: string
      omittedParts: number
      reason: ReplayOmission
    }>
  | Readonly<{ kind: 'reasoning-disabled'; reason: 'foreign-prefix' }>
  | Readonly<{ kind: 'usage-inconsistent'; field: string }>
  /** The upstream changed the request before it ran: what it did, where, and why; never content. */
  | Readonly<{ kind: 'upstream-transformed'; type: string; path: string; reason: string }>
  | Readonly<{ kind: 'replay-refused'; path: string | null; reason: string }>
  | Readonly<{ kind: 'event-skipped'; type: string }>
export type TransportTermination =
  | Exclude<Termination, { kind: 'interrupted' }>
  | Readonly<{ kind: 'interrupted'; stop: 'confirmed' }>
export type JobHandle = Readonly<{
  id: string
  poll: string
  result: string | null
  cancel: string | null
}>
export type TransportFact =
  | (Readonly<{ kind: 'block-open'; index: string; mode: 'append' | 'replace' }> & GrowingContent)
  | Readonly<{ kind: 'block-delta'; index: string; delta: string }>
  | Readonly<{ kind: 'block-replace'; index: string; value: string }>
  | Readonly<{ kind: 'block-seal'; index: string; block: ModelBlock }>
  | Readonly<{ kind: 'trim'; index: string; removed: string; reason: string }>
  | Readonly<{ kind: 'account'; event: string; value: CallAccountReport }>
  | Readonly<{ kind: 'diagnostic'; value: ProviderDiagnostic }>
  | Readonly<{ kind: 'replay-not-accepted'; messages: readonly MessageId[] }>
  | Readonly<{ kind: 'response'; request: string | null }>
  | Readonly<{ kind: 'connect-retry'; reason: ConnectRetryReason }>
  | Readonly<{ kind: 'submitted'; job: JobHandle }>
  | Readonly<{ kind: 'ended'; termination: TransportTermination }>
export type ProductFact = Readonly<{
  kind: 'product'
  index: string
  output: GenerationMediaOutput
  mediaType: string | null
  bytes: AsyncIterable<Uint8Array>
}>
export type SentFact = TransportFact | ProductFact
export type IndependentModelFact =
  | TransportFact
  | Readonly<{ kind: 'not-started'; reason: 'cancelled' }>
  | Readonly<{ kind: 'not-started'; reason: 'rejected'; failure: TransportFailure }>
export type MaterializedMedium = Readonly<{
  reference: ContentReference
  mediaType: string
  bytes: string
}>
export type OmittedMedium = Readonly<{
  reference: ContentReference
  reason: 'request-over-limit'
  placeholder: string
}>
export type MaterializationReceipt = Readonly<{
  supplier: Adoption
  representation: Adoption
  payloadDigest: string
  media?: readonly MaterializedMedium[]
  omitted?: readonly OmittedMedium[]
  replayFormat?: string
  /** The prefix the request was encoded on; present with a replay format. */
  replayPrefix?: string
  /** The request carried reasoning state back; present, with a replay format, only when it did. */
  replayCarried?: true
  wire?: WireRecord
}>
export interface MaterializedTransport {
  readonly receipt: MaterializationReceipt
  start(signal: AbortSignal): AsyncIterable<SentFact>
  close(): Promise<void>
}
export type LiveFact =
  | Readonly<{ kind: 'opened'; expiresAt: string | null }>
  | Readonly<{ kind: 'refused'; fault: ModelFault }>
  | Readonly<{
      kind: 'event'
      event: Extract<LiveEvent, { t: 'transcript' | 'answer' | 'delegation' | 'asleep' }>
    }>
  | Readonly<{ kind: 'command'; id: ModelOperationId; outcome: LiveCommandOutcome }>
  | Readonly<{ kind: 'media'; frame: MediaFrame }>
  | Readonly<{ kind: 'account'; event: string; value: CallAccountReport }>
  | Readonly<{ kind: 'upstream'; session: string }>
  | Readonly<{ kind: 'closed' }>
export interface LiveInput {
  send(command: LiveCommand, id: ModelOperationId): 'sent' | 'closed'
  media(frame: MediaFrame): 'sent' | 'dropped'
  close(): void
}
export type LiveSession = Readonly<{ facts: AsyncIterable<LiveFact>; input: LiveInput }>
export interface MaterializedLiveTransport {
  readonly receipt: MaterializationReceipt
  open(signal: AbortSignal): LiveSession
  close(): Promise<void>
}
export interface PreparedTransport {
  materialize(
    signal: AbortSignal,
  ): Promise<Outcome<MaterializedTransport | MaterializedLiveTransport, MaterializeFailure>>
  close(): Promise<void>
}
export type ContinuedPrefix =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'unreadable' }>
  | Readonly<{
      kind: 'known'
      prefix: WirePrefix
      sentAt: string | null
      unaccepted?: readonly MessageId[]
    }>
export type LiveDevice = Readonly<{
  offer: string
  answer(sdp: string): Promise<boolean>
  notOpened(reason: LiveNotOpened): void
}>
export type TransportDispatch = Readonly<{
  unaccepted: readonly MessageId[]
  requestBytes?: string
  continued?: ContinuedPrefix
  device?: LiveDevice
  keepAlive?: true
  batch?: true
}>
export type JobAnswer<F = TransportFact> =
  | Readonly<{ kind: 'running' }>
  | Readonly<{ kind: 'finished'; facts: AsyncIterable<F> }>
  | Readonly<{ kind: 'unkept'; diagnostic: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
export type JobCancelAnswer = 'requested' | 'unsupported' | 'unavailable'
export type JobDropAnswer = 'dropped' | 'unsupported' | 'unavailable'
export interface ModelTransport {
  prepare(
    request: FixedModelRequest,
    supplier: Supplier,
    dispatch: TransportDispatch,
  ): Promise<Outcome<PreparedTransport, TransportFailure>>
  follow?(
    request: FixedModelRequest | undefined,
    supplier: Supplier,
    job: JobHandle,
    signal: AbortSignal,
  ): Promise<JobAnswer<SentFact>>
  cancelJob?(supplier: Supplier, job: JobHandle, signal: AbortSignal): Promise<JobCancelAnswer>
  dropJob?(supplier: Supplier, job: JobHandle, signal: AbortSignal): Promise<JobDropAnswer>
}
export type ExecutionRef = Readonly<{
  tenant: TenantId
  call: ModelCallId
  instance: ModelInstanceId
  generation: string
}>
export type WriteContext = ExecutionRef &
  Readonly<{
    operation: ModelOperationId
    expected: Revision
  }>
export type CommitQuery<T> =
  | Readonly<{ kind: 'committed'; value: T }>
  | Readonly<{ kind: 'rolled-back' }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'not-committed' }>
export type DispatchPlan = Readonly<{
  dispatch: DispatchId
  supplier: Supplier
  policyDecision: DurableEvidence | null
  keepAlive?: true
  batch?: true
}>
export type RetryDecision =
  | Readonly<{ kind: 'stop'; fault: ModelFault }>
  | Readonly<{ kind: 'retry'; supplier: Supplier; notBefore: string; basis: Adoption }>
  | Readonly<{ kind: 'resend-unaccepted'; supplier: Supplier }>
  | Readonly<{ kind: 'resend-smaller'; supplier: Supplier; requestBytes: string }>
export type RetryPosition = Readonly<{
  operation: ModelOperationId
  dispatch: DispatchId
  policy: Adoption
  consumer: ConsumerRef
}>
export type RetryResolution =
  | Readonly<{ kind: 'pending'; position: RetryPosition }>
  | Readonly<{
      kind: 'decided'
      position: RetryPosition
      decision: RetryDecision
      source: DurableEvidence
    }>
export type RecoveryRecord = Readonly<{
  state: CallState
  request: FixedRequestHead
  initiator: ActorRef
  admission: ModelOperationId
  execution: ExecutionRef | null
  retry: RetryDecision | null
  retryPosition: RetryPosition | null
  retrySource?: DurableEvidence | null
  /** The ending the store holds the latest dispatch to; a settlement carries it. Null before one. */
  logicalTerminal: Termination | null
  unresolved: readonly ModelOperationId[]
  tasks: readonly ('execute' | 'control' | 'handoff' | 'cleanup' | 'account')[]
}>
export type ControlRecord = Readonly<{ state: CallState; request: FixedRequestHead | null }>
export type CallOrigin = Readonly<{
  admission: ModelOperationId
  consumer: ConsumerRef
  custody: CustodyState
}>
export type LateDispatchFact =
  | Readonly<{ kind: 'account'; event: string; value: CallAccountReport }>
  | Readonly<{ kind: 'terminal'; event: string; actual: Termination }>
  | Readonly<{ kind: 'cost-miss'; event: string; final: boolean }>
  | Readonly<{ kind: 'products'; event: string; products: readonly ModelBlock[] }>
  | Readonly<{ kind: 'products-delivered'; event: string }>
export type CostLookupAnswer =
  | Readonly<{ kind: 'found'; cost: CallAccountReport['cost']; place: string }>
  | Readonly<{ kind: 'missed' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'unsupported' }>
export interface ModelCommands<P> {
  admit(input: Admit<P>): Reply<Admission>
  recall(input: CallAccess<P> & Readonly<{ admission: ModelOperationId }>): Reply<Lookup>
  scanPending(
    input: Access<P> & Readonly<{ after: string | null; limit: number }>,
  ): Reply<Readonly<{ calls: readonly ModelCallId[]; next: string | null }>>
  loadRecovery(input: CallAccess<P>): Reply<RecoveryRecord>
  loadControl(input: CallAccess<P>): Reply<ControlRecord>
  loadOrigin(input: CallAccess<P>): Reply<CallOrigin>
  loadRequest(input: CallAccess<P>): Reply<FixedModelRequest>
  claim(
    input: CallAccess<P> &
      Readonly<{
        instance: ModelInstanceId
        operation: ModelOperationId
        continuity: DurableEvidence
      }>,
  ): Reply<ExecutionRef>
  prepareDispatch(input: WriteContext & DispatchPlan): Reply<Revision>
  recordMaterialization(
    input: WriteContext &
      Readonly<{
        dispatch: DispatchId
        receipt: MaterializationReceipt
        window: string
        continued?: ContinuedCall
      }>,
  ): Reply<Readonly<{ revision: Revision; source: DurableEvidence }>>
  recordSend(
    input: WriteContext &
      Readonly<{ dispatch: DispatchId; state: 'started' | 'unknown' | 'not-sent' }>,
  ): Reply<Revision>
  openReceiveWindow(
    input: WriteContext & Readonly<{ dispatch: DispatchId; window: string }>,
  ): Reply<Revision>
  preserve(
    input: WriteContext &
      Readonly<{
        dispatch: DispatchId
        window: string
        facts: readonly TransportFact[]
        /** When each fact reached Model, aligned with `facts`; null where the clock could not be read. */
        arrivals?: readonly (string | null)[]
      }>,
  ): Reply<Snapshot>
  recordLateFact(
    input: Access<P> &
      Readonly<{
        call: ModelCallId
        dispatch: DispatchId
        operation: ModelOperationId
        source: DurableEvidence
        fact: LateDispatchFact
      }>,
  ): Reply<Readonly<{ revision: Revision; recovered: boolean }>>
  prepareRetry(input: WriteContext & Readonly<{ dispatch: DispatchId }>): Reply<RetryPosition>
  decideRetry(
    input: WriteContext &
      Readonly<{ position: RetryPosition; decision: RetryDecision; source: DurableEvidence }>,
  ): Reply<Revision>
  settle(
    input: WriteContext & Readonly<{ termination: Termination; events?: Settlement['events'] }>,
  ): Reply<Settlement>
  control(
    input: Mutation<P> &
      Readonly<{ intent: Extract<ControlState, { kind: 'requested' }>['intent'] }>,
  ): Reply<ControlState>
  recordPropagation(
    input: WriteContext & Readonly<{ propagation: 'sent' | 'unavailable' }>,
  ): Reply<ControlState>
  acquireRead(input: Mutation<P> & Readonly<{ result: ResultVersion }>): Reply<ReadStart>
  nextRead(input: CallAccess<P> & Readonly<{ read: ReadId; after: string }>): Reply<ReadState>
  endRead(input: CallAccess<P> & Readonly<{ read: ReadId }>): Reply<ReadState>
  handoff(input: AckInput<P>): Reply<AckReceipt>
  abandon(input: AbandonInput<P>): Reply<AbandonReceipt>
  confirmAccount(
    input: CallAccess<P> &
      Readonly<{
        operation: ModelOperationId
        dispatch: DispatchId
        revision: string
        closure: AccountClosure
      }>,
  ): Reply<Revision>
  advanceCleanup(
    input: ExecutionRef & Readonly<{ operation: ModelOperationId }>,
  ): Reply<CustodyState>
  keepWarm(input: Mutation<P> & Readonly<{ until: string }>): Reply<void>
  releaseWarmth(input: Mutation<P>): Reply<void>
  endKeepAlive(
    input: ExecutionRef & Readonly<{ operation: ModelOperationId; dispatch: DispatchId }>,
  ): Reply<void>
  query(
    input: CallAccess<P> & Readonly<{ operation: ModelOperationId }>,
  ): Reply<CommitQuery<Readonly<{ revision: Revision }>>>
  dispatches(input: CallAccess<P>): Reply<readonly DispatchRecord[]>
}
export type SendDemand<P> = CallAccess<P> &
  Readonly<{
    execution: ExecutionRef
    dispatch: DispatchId
    request: FixedModelRequest
    supplier: Supplier
    consumer: ConsumerRef
    initiator: ActorRef
    keepAlive?: true
    batch?: true
  }>
export type JobFollow<P> = Pick<
  SendDemand<P>,
  'principal' | 'tenant' | 'call' | 'dispatch' | 'consumer'
> &
  Partial<Pick<SendDemand<P>, 'request'>>
export type SendResult =
  | Readonly<{ kind: 'started'; window: string; facts: AsyncIterable<TransportFact> }>
  | Readonly<{ kind: 'started-live'; window: string; session: LiveSession }>
  | Readonly<{ kind: 'not-started'; failure: ModelFailure }>
  | Readonly<{ kind: 'unknown'; dispatch: DispatchId; diagnostic: string }>
export interface ModelSendBoundary<P> {
  send(input: SendDemand<P>, signal: AbortSignal): Promise<SendResult>
  lookupCost?(
    input: CallAccess<P> & Readonly<{ dispatch: DispatchId }>,
    signal: AbortSignal,
  ): Promise<CostLookupAnswer>
  follow?(input: JobFollow<P>, signal: AbortSignal): Promise<JobAnswer>
  cancelJob?(
    input: CallAccess<P> & Readonly<{ dispatch: DispatchId }>,
    signal: AbortSignal,
  ): Promise<JobCancelAnswer>
  dropJob?(
    input: CallAccess<P> & Readonly<{ dispatch: DispatchId }>,
    signal: AbortSignal,
  ): Promise<JobDropAnswer>
  /** Model sends this dispatch no more: what the boundary still holds for it, sent with this same demand, is let go. */
  letGo?(input: SendDemand<P>): Promise<void>
}
export interface ModelRetryPolicy<P> {
  decide(
    input: CallAccess<P> &
      Readonly<{
        position: RetryPosition
        initiator: ActorRef
        request: FixedModelRequest
        dispatches: readonly DispatchRecord[]
        failure: ModelFault
      }>,
  ): Reply<RetryResolution>
  inspect(input: CallAccess<P> & Readonly<{ position: RetryPosition }>): Reply<RetryResolution>
}
export type Publication = Readonly<{
  execution: ExecutionRef
  registration: string
}>
export interface ModelClock {
  now(): string
  waitUntil(instant: string, signal: AbortSignal): Promise<'elapsed' | 'cancelled'>
}
export interface ModelInstanceDirectory<P> {
  connect(input: CallAccess<P>): Reply<LiveRoute<P>>
}
export interface ModelInstanceHost<P> {
  schedule(
    input: Readonly<{ tenant: TenantId; call: ModelCallId; notBefore?: string }>,
  ): Reply<Readonly<{ queued: true }>>
  unschedule?(input: Readonly<{ tenant: TenantId; call: ModelCallId }>): void
  publish(input: ExecutionRef, handle: ModelHandle<P>): Reply<Publication>
  withdraw(input: Publication): Reply<Readonly<{ removed: boolean }>>
  directory: ModelInstanceDirectory<P>
}
export interface ModelProvider<P> {
  readonly runtime: ModelRuntime<P>
  quiesce(): Reply<Readonly<{ pending: string; running: string }>>
}
