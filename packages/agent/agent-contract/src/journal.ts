import type { CompactionBaton, PreparedCompactionCommit } from './compaction.ts'
import type { CompactionSource } from './compaction-ending.ts'
import type { ToolOperationRef } from '@omne-harness/tool-contract'
import type { Message } from '@omne-harness/message'
import type { InputBatch, PendingCall, ProducedResult, Reply } from './evaluation.ts'
import type { LoopData } from './loop-record-shape.ts'
import type {
  HandoffOutcome,
  HandoffReference,
  HandoffRequest,
  HandoffResolution,
  InputEntry,
  InvokeRuntimeContext,
  PendingHandoff,
} from './passages.ts'
import type {
  AgentExecutionControl,
  AgentExecutionEvents,
  AgentExecutionInput,
  AgentExecutionRecovery,
  CommandReceipt,
  ControlStage,
  ExecutionMutation,
} from './execution.ts'
import type {
  Access,
  ActionId,
  InputId,
  AgentExecutionId,
  AgentOperationId,
  Authority,
  ConsumptionId,
  DurableEvidence,
  ExecutionRevision,
} from './identity.ts'

export type CallerCommit =
  | Readonly<{ kind: 'none' }>
  | Readonly<{
      kind: 'message'
      message: Message
      source: DurableEvidence
      admission: DurableEvidence
    }>
  | Readonly<{
      kind: 'context-transition'
      value: PreparedCompactionCommit
      admission: DurableEvidence
    }>
  | Readonly<{
      kind: 'custody'
      result: ProducedResult
      consumption: ConsumptionId
      retained: DurableEvidence
    }>
  | Readonly<{
      kind: 'processed'
      result: ProducedResult
      consumption: ConsumptionId
      completion: DurableEvidence
      compaction?: UnadoptedCompaction
    }>
export type UnadoptedCompaction = Readonly<{
  calledFor: CompactionSource
  reason: string
}> &
  (
    | Readonly<{
        ending:
          | 'nothing-to-compact'
          | 'handoffs-spent'
          | 'failed'
          | 'cancelled'
          | 'adoption-refused'
          | 'cannot-fit'
      }>
    | Readonly<{ ending: 'handoff-advised'; baton: CompactionBaton }>
  )
export type EffectIntent = Readonly<{
  action: ActionId
  pending: PendingCall
  authority: Authority
}>
export type HandoffChange =
  | Readonly<{ kind: 'prepare'; request: PendingHandoff }>
  | Readonly<{ kind: 'resolve'; outcome: HandoffOutcome }>
export type HandoffHistory =
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'committed'; operation: AgentOperationId; revision: ExecutionRevision }>
  | Readonly<{ kind: 'not-applicable' }>
  | Readonly<{ kind: 'retained'; disposition: DurableEvidence }>
export type ExecutionHandoff = Readonly<{
  handoff: HandoffReference
  request: HandoffRequest
  prepared: DurableEvidence | null
  resolution: Extract<HandoffResolution, { kind: 'recorded' | 'excluded' }> | null
  history: HandoffHistory
}>
export type OriginalInputAcceptance = Readonly<{
  entry: InputEntry
  handoff: Extract<HandoffReference, { kind: 'input' }>
  outcome: HandoffOutcome
}>
export type JournalSubmitLineage =
  | Readonly<{ kind: 'new-input'; original: OriginalInputAcceptance }>
  | Readonly<{ kind: 'recognize-input'; original: OriginalInputAcceptance }>
export interface AgentJournalAttachment<P> {
  attach(
    input: ExecutionMutation<P> &
      Readonly<{
        instance: InvokeRuntimeContext['instance']
        grant: DurableEvidence | null
        recovery: DurableEvidence
        takeover: DurableEvidence | null
      }>,
  ): Reply<Readonly<{ receipt: CommandReceipt; authority: Authority }>>
  detach(input: Parameters<AgentExecutionRecovery<P>['detach']>[0]): Reply<DurableEvidence>
}
export interface AgentJournalRecording<P> {
  submit(
    input: Parameters<AgentExecutionInput<P>['submit']>[0] &
      Readonly<{ lineage: JournalSubmitLineage }>,
  ): Reply<CommandReceipt>
  control(input: Parameters<AgentExecutionControl<P>['control']>[0]): Reply<CommandReceipt>
  acknowledge(input: Parameters<AgentExecutionEvents<P>['acknowledge']>[0]): Reply<CommandReceipt>
  /** Ends the record as failed without its loop entries; refused while the Run of the execution has no terminal (Agent SPEC「放弃」). */
  abandon(input: ExecutionMutation<P> & Readonly<{ cause: DurableEvidence }>): Reply<CommandReceipt>
  recordResult(
    input: ExecutionMutation<P> &
      Readonly<{
        result: ProducedResult
        consumption: ConsumptionId
        transfer:
          | Extract<CallerCommit, { kind: 'custody' | 'processed' }>
          | Readonly<{ kind: 'none' }>
        release:
          | Readonly<{ kind: 'pending' }>
          | Readonly<{ kind: 'confirmed'; receipt: DurableEvidence }>
      }>,
  ): Reply<CommandReceipt>
  recordControl(
    input: ExecutionMutation<P> &
      Readonly<{
        target: AgentOperationId
        toolOperation?: ToolOperationRef
        stage: Exclude<ControlStage, 'accepted'>
        state: 'reached' | 'unresolved'
        source: DurableEvidence
      }>,
  ): Reply<CommandReceipt>
}
/** Where one input came from: its source, and whether a Run ends without waiting for it (`rides`); a background outcome also names the call and how it ended, a live one what the call said, another what its producer said. */
export type InputProvenance = Readonly<{
  source: string
  background?: Readonly<{ call: string; ended: string }>
  live?: LoopData
  said?: LoopData
  asks?: 'compaction'
  rides?: true
}>
export type SourceReachAnswer = 'unreachable' | 'waiting'
export interface AgentJournalReading<P> {
  inputs(
    input: Access<P> &
      Readonly<{ execution: AgentExecutionId; watermark: DurableEvidence; most?: number }>,
  ): Reply<
    Readonly<{
      batch: InputBatch
      messages: readonly Message[]
      provenance: readonly InputProvenance[]
    }>
  >
  /** Whether inputs of these sources can still come to the execution (SE-46); unavailable while the coordinator cannot tell yet. */
  reach(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; sources: readonly string[] }>,
  ): Reply<SourceReachAnswer>
  query(input: ExecutionMutation<P>): ReturnType<AgentExecutionRecovery<P>['query']>
  /** The acceptance of one input by its identity, open or closed; null when it was never accepted. */
  inputAcceptance(
    input: Access<P> & Readonly<{ execution: AgentExecutionId; input: InputId }>,
  ): Reply<OriginalInputAcceptance | null>
  readonly output: Pick<AgentExecutionEvents<P>, 'read' | 'events'>
}
export type JournalCapabilities = Readonly<{
  coordination: 'standalone' | 'coordinated'
  participants: ReadonlySet<Exclude<CallerCommit['kind'], 'none'>>
}>
export interface AgentJournal<P>
  extends AgentJournalAttachment<P>, AgentJournalRecording<P>, AgentJournalReading<P> {
  readonly capabilities: JournalCapabilities
}
