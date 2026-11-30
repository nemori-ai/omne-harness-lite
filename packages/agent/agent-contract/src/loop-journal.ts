import type { AdoptedRequest, InputBatch, ModelReplyAdmission, Reply } from './evaluation.ts'
import type {
  AgentEventBody,
  CommandReceipt,
  ControlRecord,
  ExecutionMutation,
  ExecutionState,
} from './execution.ts'
import type {
  Access,
  Adoption,
  AgentExecutionId,
  Authority,
  DurableEvidence,
  ExecutionRevision,
} from './identity.ts'
import type {
  CallerCommit,
  EffectIntent,
  HandoffChange,
  OriginalInputAcceptance,
} from './journal.ts'
import type { LoopAdoptionPin, LoopRecordEntry } from './loop-record.ts'
import type { InvokeRuntimeContext, PendingHandoff } from './passages.ts'

/** The format of a loop execution record: an execution opened with it keeps no checkpoint, and `load` answers `invalid` on `execution` for it. */
export const LOOP_RECORD_SCHEMA: Adoption = Object.freeze({
  owner: 'packages/agent/agent-contract',
  name: 'loop-record',
  revision: '2',
  digest: 'agent-contract:loop-record/2',
})

export type LoopJournalOpen<P> = ExecutionMutation<P> &
  Readonly<{
    originals: readonly [OriginalInputAcceptance, ...OriginalInputAcceptance[]]
    runtime: InvokeRuntimeContext
    adoption: LoopAdoptionPin
  }>

export type LoopJournalCommit<P> = ExecutionMutation<P> &
  Readonly<{
    authority: Authority
    expected: ExecutionRevision
    /** Empty only when the commit restates issued effects to record that Tool accepted them, or prepares a handoff. */
    append: readonly LoopRecordEntry[]
    events: readonly Exclude<AgentEventBody, { kind: 'ended' | 'entry' }>[]
    effects: readonly EffectIntent[]
    caller: CallerCommit
    /** A message the execution writes is prepared before message admission judges it, and resolved where it applies. */
    handoff?: Extract<HandoffChange, { kind: 'prepare' | 'resolve' }>
    replyAdmission?: ModelReplyAdmission
    adopted?: Readonly<{ request: AdoptedRequest; coverage: DurableEvidence | null }>
  }>

export type LoopRecordRead = Readonly<{
  revision: ExecutionRevision
  entries: readonly LoopRecordEntry[]
  inputWatermark: DurableEvidence
  /** The effects as the Journal holds them: one still `intent` was not yet handed to its callee. */
  effects: readonly EffectIntent[]
  history: DurableEvidence
  executionAttachment: Authority | null
  definition: Adoption
  inputBatch: InputBatch | null
  controls: readonly ControlRecord[]
  state: ExecutionState
  /** The handoff prepared and not yet resolved: message admission is asked about this request, not a new one. */
  handoff: PendingHandoff | null
}>

export interface AgentLoopJournal<P> {
  openLoop(
    input: LoopJournalOpen<P>,
  ): Reply<Readonly<{ receipt: CommandReceipt; authority: Authority }>>
  appendLoop(input: LoopJournalCommit<P>): Reply<CommandReceipt>
  /** A checkpoint execution keeps no loop record: it answers `invalid` on `execution`. */
  loadLoop(input: Access<P> & Readonly<{ execution: AgentExecutionId }>): Reply<LoopRecordRead>
}
