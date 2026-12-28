import type {
  CompactionInputRef,
  CompactionResultIdentity,
  CompactionTaskIdentity,
  PreparedCompactionCommit,
} from './compaction.ts'
import type { CompactionMessage } from '@omne-harness/message'
import type { JsonValue } from '@omne-harness/json-text'
import type * as M from '@omne-harness/model-contract'
import type { CompactionSource } from './compaction-ending.ts'
import type { ModelPurpose, InputBatch, RuntimeConditions, Reply } from './evaluation.ts'
import type {
  Access,
  Adoption,
  ActionId,
  Authority,
  ConsumerRef,
  DurableEvidence,
  PassageId,
  ConsumptionId,
} from './identity.ts'

export type ModelRecipient = Readonly<{ route: string; profile: Adoption }>
export type SelectedModel = Readonly<{
  recipient: ModelRecipient
  resolution: Extract<M.ProfileResolution<'llm'>, { kind: 'resolved' }> &
    Readonly<{ selectable: true }>
  parameters: readonly M.Parameter[]
  tools: DurableEvidence
  evidence: DurableEvidence
}>
export interface ModelSelection<P> {
  select(
    input: Access<P> &
      Readonly<{
        advance: Authority
        scope: DurableEvidence
        purpose: ModelPurpose
        position: ConsumerRef
        history: DurableEvidence
        conditions: RuntimeConditions
        alterations: readonly DurableEvidence[]
        /** The model a node names for this one request, in place of the one the session chose. */
        route?: string
      }>,
  ): Reply<SelectedModel>
}
export type Preparation = Readonly<{
  id: ActionId
  purpose: ModelPurpose
  position: ConsumerRef
  source: DurableEvidence
  state: JsonValue
  schema: Adoption
}> &
  (
    | Readonly<{
        kind: 'assembled'
        input: M.AssembledModelInput
        budget: DurableEvidence
        recipient: ModelRecipient
        coverage: DurableEvidence
      }>
    | Readonly<{
        kind: 'ready'
        request: M.LlmModelRequest
        budget: DurableEvidence
        recipient: ModelRecipient
        coverage: DurableEvidence
      }>
    | Readonly<{
        kind: 'needs-compaction'
        calledFor: CompactionSource
        original: Readonly<{
          input: DurableEvidence
          alterations: readonly DurableEvidence[]
          beforeModelCall: readonly PassageId[] | null
        }>
        input: CompactionInputRef
      }>
    | Readonly<{ kind: 'cannot-fit'; reason: 'fixed' | 'after-compaction'; diagnostic: string }>
  )
export type SavedPreparation = Extract<Preparation, { kind: 'needs-compaction' | 'cannot-fit' }>
export type CompactionState = Readonly<{
  action: ActionId
  task: CompactionTaskIdentity
  provider: Adoption
  consumer: ConsumerRef
  input: CompactionInputRef
  consumption: ConsumptionId
  result: CompactionResultIdentity | null
  received: DurableEvidence | null
  transition: DurableEvidence | null
  ended: 'committed' | 'failed' | null
}>
export type CompactionAssessment =
  | Readonly<{ kind: 'accepted'; value: PreparedCompactionCommit }>
  | Readonly<{ kind: 'cannot-fit'; diagnostic: string }>
export type FinalRequest = Readonly<{
  preparation: ActionId
  request: M.LlmModelRequest
  recipient: ModelRecipient
  coverage: DurableEvidence
  alterations: readonly DurableEvidence[]
}>
/** The live model an opening is prepared for: its name, the profile it resolved to, and the limits of that profile. */
export type OpeningRecipient = Readonly<{ route: string; profile: Adoption; limits: M.LiveLimits }>
export type OpeningTurn = Readonly<{ role: 'developer' | 'user' | 'assistant'; text: string }>
/** What an opening shows of how it was made; the preparer gives its record, the caller keeps it as it is. */
export type OpeningCoverage = Readonly<{
  history: Readonly<{
    epoch: string
    read: number
    dropped: number
    delivered: number
    tokens: number
  }>
  measurement: 'counted'
  instructions: Readonly<{ tokens: number; cut: number }>
  placeholders: number
  record: DurableEvidence
}>
export type Opening =
  | Readonly<{
      kind: 'ready'
      /** The system prompt for the live model; the call's instructions are these, then the node's own. */
      instructions: string
      history: readonly OpeningTurn[]
      /** How many of the first turns each shorter history keeps, for an upstream that refuses this one. */
      shorter: readonly number[]
      coverage: OpeningCoverage
    }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** What a live call is told first: the prepared instructions, then the node's own after a blank line. */
export const OPENING_INSTRUCTIONS_JOINT = '\n\n'
export function openingInstructions(prepared: string, own: string): string {
  return prepared === '' ? own : `${prepared}${OPENING_INSTRUCTIONS_JOINT}${own}`
}

export interface RequestPreparation<P> {
  prepare(
    input: Access<P> &
      Readonly<{
        advance: Authority
        action: ActionId
        purpose: ModelPurpose
        position: ConsumerRef
        history: DurableEvidence
        inputs: InputBatch
        conditions: RuntimeConditions
        selection: SelectedModel
        previous: Preparation | null
        afterCompaction?: true
        asksNothing?: true
        alterations: readonly DurableEvidence[]
        beforeModelCall: readonly PassageId[] | null
        definition?: Adoption
      }>,
  ): Reply<Preparation>
  assessCompaction(
    input: Access<P> &
      Readonly<{
        advance: Authority
        original: Extract<Preparation, { kind: 'needs-compaction' }>
        task: CompactionTaskIdentity
        consumption: ConsumptionId
        result: CompactionResultIdentity
        received: DurableEvidence
        message: CompactionMessage
      }>,
  ): Reply<CompactionAssessment>
  resume(
    input: Access<P> &
      Readonly<{
        advance: Authority
        original: Extract<Preparation, { kind: 'needs-compaction' }>
        transition: DurableEvidence
        history: DurableEvidence
        selection: SelectedModel
      }>,
  ): Reply<Exclude<Preparation, { kind: 'needs-compaction' }>>
  /** The opening of a live call: a preparation whose recipient is the live model; it writes no history. */
  prepareOpening(
    input: Access<P> &
      Readonly<{
        advance: Authority
        action: ActionId
        position: ConsumerRef
        history: DurableEvidence
        inputs: InputBatch
        conditions: RuntimeConditions
        recipient: OpeningRecipient
        instructions: string
        definition?: Adoption
      }>,
  ): Reply<Opening>
}
export interface CurrentConditions<P> {
  read(
    input: Access<P> & Readonly<{ advance: Authority; previous: DurableEvidence | null }>,
  ): Reply<RuntimeConditions>
}
