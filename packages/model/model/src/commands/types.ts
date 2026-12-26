import type { FixedRequestHead } from '@omne-harness/model-contract/provider'
import type { Outcome } from '@omne-harness/operation-result'
import type { ModelInitialRun } from './initial.ts'
import type { CommandWrite, RunScope } from './storage.ts'
import type { StreamAssembly } from '@omne-harness/stream-arrival'
import type {
  Access,
  Admission,
  Adoption,
  CallState,
  ConsumerRef,
  ProviderName,
  DispatchRecord,
  DurableEvidence,
  FixedModelRequest,
  Handoff,
  MaterializationReceipt,
  ModelCallId,
  ModelFailure,
  ModelInvocationRef,
  ModelOperationId,
  OutputCursor,
  ReadId,
  ReadState,
  ResultTrim,
  ResultVersion,
  RetryDecision,
  RetryPosition,
  Revision,
  Settlement,
  Snapshot,
  Supplier,
  Termination,
  VisibleBlock,
} from '@omne-harness/model-contract'
import type {
  ActorRef,
  ExecutionRef,
  LateDispatchFact,
  ModelClock,
  ModelConsumerOwnerDeclaration,
  ProviderDiagnostic,
  SendDemand,
  TransportFact,
} from '@omne-harness/model-contract/provider'

export type CommandAction =
  | 'admit'
  | 'inspect'
  | 'read-account'
  | 'facts'
  | 'content'
  | 'control'
  | 'handoff'
  | 'account'
  | 'recovery'
  | 'observe'
  | 'send'
export type CommandResource =
  | Readonly<{ kind: 'tenant' }>
  | Readonly<{ kind: 'call'; call: ModelCallId; consumer: ConsumerRef | null }>
export interface ModelCommandsAuthority<P> {
  authorize(
    input: Readonly<{ action: CommandAction; access: Access<P>; resource: CommandResource }>,
  ): Outcome<ActorRef, ModelFailure>
  execution(input: ExecutionRef): Outcome<ActorRef, ModelFailure>
}
export type EvidenceContext = Readonly<{
  execution: ExecutionRef | null
  call: ModelCallId
  consumer: ConsumerRef
  request: FixedRequestHead
  requestDigest: string
}> &
  Pick<ExecutionRef, 'tenant'>
export type HandoffEvidenceInput = Omit<EvidenceContext, 'request' | 'requestDigest'> &
  Readonly<{
    result: ResultVersion
    evidence: Handoff
    reference: ModelInvocationRef
    principal: unknown
  }>
export type HandoffEvidenceAnswer =
  | Outcome<DurableEvidence, ModelFailure>
  | Promise<Outcome<DurableEvidence, ModelFailure>>
export interface ModelCommandsEvidence {
  readonly adoption: Adoption
  continuity(
    input: EvidenceContext & Readonly<{ successor: string; source: DurableEvidence }>,
  ): Outcome<DurableEvidence, ModelFailure>
  materialization(
    input: EvidenceContext &
      Readonly<{ dispatch: string; supplier: Supplier; receipt: MaterializationReceipt }>,
  ): Outcome<DurableEvidence, ModelFailure>
  lateFact(
    input: Omit<EvidenceContext, 'request' | 'requestDigest'> &
      Readonly<{
        dispatch: string
        supplier: Supplier
        /** The upstream's id of this dispatch's request, when its response header gave one. */
        upstreamRequest: string | null
        source: DurableEvidence
        fact: LateDispatchFact
      }>,
  ): Outcome<DurableEvidence, ModelFailure>
  retry(
    input: EvidenceContext &
      Readonly<{ position: RetryPosition; decision: RetryDecision; source: DurableEvidence }>,
  ): Outcome<DurableEvidence, ModelFailure>
  handoff(input: HandoffEvidenceInput): HandoffEvidenceAnswer
  receive(
    input: EvidenceContext &
      Readonly<{
        dispatch: string
        window: string
        facts: readonly TransportFact[]
        batchDigest: string
      }>,
  ): Outcome<
    Readonly<{
      window: string
      batchDigest: string
      paused: true
      noPrefetch: true
      /** The batches saved so far, this one with them, are all the transport gave since the send. */
      sinceStart?: true
    }>,
    ModelFailure
  >
}
export type ModelCommandsLimits = Readonly<{
  scanPageCalls: number
  resultPageParts: number
  resultPageTargetBytes: number
  readIdleMs: number
  unacknowledgedResults: number
  /** How often a call may go out to its supplier before it has content; absent: twice. */
  sends?: number
}>
export type ResultPaging = Pick<ModelCommandsLimits, 'resultPageParts' | 'resultPageTargetBytes'>
export type ModelCommandsCoreOptions<P> = Readonly<{
  initialRun?: ModelInitialRun<P>
  owners: readonly ModelConsumerOwnerDeclaration[]
  authority: ModelCommandsAuthority<P>
  evidence: readonly ModelCommandsEvidence[]
  clock: Pick<ModelClock, 'now'>
  limits: ModelCommandsLimits
}>
export type ConfirmationSeen = Readonly<{
  call: CallDocument | undefined
  operation: Binding | undefined
}>
export type ConfirmationStage =
  | Readonly<{ kind: 'write'; tenant: string; write: CommandWrite }>
  | Readonly<{ kind: 'publish'; tenant: string; call: CallDocument }>
export type ModelConfirmationPass = Readonly<{
  scope: RunScope | null
  seen: ConfirmationSeen | null
  staged: ConfirmationStage | null
}>
export type ModelRunCompletion =
  | Readonly<{ kind: 'confirmed' }>
  | Readonly<{ kind: 'failed'; failure: ModelFailure }>
  | Readonly<{ kind: 'threw' }>
export type ModelConfirmationDiagnostic = Readonly<{
  kind: 'initial-confirmation-failed' | 'observation-confirmation-failed'
}>
export type ModelBeforePublish = (
  pass: ModelConfirmationPass | null,
  completion: ModelRunCompletion,
) => void
export const MODEL_WRITE_METHODS = [
  'admit',
  'claim',
  'prepareDispatch',
  'recordMaterialization',
  'recordSend',
  'openReceiveWindow',
  'preserve',
  'recordLateFact',
  'prepareRetry',
  'decideRetry',
  'settle',
  'control',
  'recordPropagation',
  'acquireRead',
  'handoff',
  'abandon',
  'confirmAccount',
  'advanceCleanup',
  'keepWarm',
  'releaseWarmth',
  'endKeepAlive',
] as const
export type ModelWriteMethod = (typeof MODEL_WRITE_METHODS)[number]

export type ModelSendSource<P> = Readonly<{
  profile: Adoption
  supplier: Adoption
  provider: ProviderName
  model: string
  official: boolean
  current(input: SendDemand<P>): Outcome<Readonly<{ authorized: boolean }>, ModelFailure>
}>

export type Receipt =
  | Readonly<{ kind: 'revision'; revision: Revision }>
  | Readonly<{ kind: 'admit'; admission: Admission }>
  | Readonly<{ kind: 'claim'; instance: string; generation: string }>
  | Readonly<{ kind: 'materialization'; revision: Revision; source: DurableEvidence }>
  | Readonly<{ kind: 'retry'; position: RetryPosition }>
  | Readonly<{ kind: 'settle'; settlement: Settlement }>
  | Readonly<{ kind: 'preserve'; cursor: OutputCursor }>
  | Readonly<{ kind: 'late'; revision: Revision }>
  | Readonly<{ kind: 'read'; read: ReadId | null }>
  | Readonly<{ kind: 'control' | 'handoff' | 'abandon' | 'cleanup' | 'warmth' }>
export type BindingBase = Readonly<{
  call: ModelCallId
  method: ModelWriteMethod
  fingerprint: string
  revision: Revision
  receipt: Receipt
}>
export type Binding = BindingBase &
  (
    | Readonly<{ status: 'committed' }>
    | Readonly<{ status: 'unknown'; effect: 'applied' | 'not-applied' }>
    | Readonly<{ status: 'rolled-back' | 'not-committed' }>
  )
export type ReadRelation = {
  id: ReadId
  lastProgress: string
  furthest: number
  state: Extract<ReadState, { kind: 'ended' }> | { kind: 'reading'; offset: number }
}
export type DispatchDocument = {
  record: DispatchRecord
  logicalTerminal: Termination | null
  windows: Map<string, 'open' | 'closed' | 'unproven'>
  events: Map<string, string>
  assembly: StreamAssembly | null
  blocks: readonly VisibleBlock[]
  nextSeq: Map<string, string>
  trims: Map<string, readonly ResultTrim[]>
  hadContent: Set<string>
  diagnostics: readonly ProviderDiagnostic[]
}
export type CallDocument = {
  state: CallState
  request: FixedRequestHead | null
  requestDigest: string
  initiator: ActorRef
  admission: ModelOperationId
  owner: ModelConsumerOwnerDeclaration
  execution: ExecutionRef | null
  dispatches: DispatchDocument[]
  retry: RetryDecision | null
  retryPosition: RetryPosition | null
  retrySource: DurableEvidence | null
  cursor: OutputCursor
  snapshots: Map<OutputCursor, Snapshot>
  reads: Map<ReadId, ReadRelation>
  cleanupFailure: string | null
  resultPaging: ResultPaging
}
export type TenantDocuments = Readonly<{
  calls: ReadonlyMap<ModelCallId, CallDocument>
  operations: ReadonlyMap<ModelOperationId, Binding>
}>
export type WriteIdentity = Pick<ExecutionRef, 'tenant' | 'call'> & {
  readonly operation: ModelOperationId
}
export type Draft = { tenant: TenantDocuments; call: CallDocument | undefined }
export type Applied<T> = { value: T; receipt: Receipt; body?: FixedModelRequest }
