import type {
  ActionId,
  AgentOperationId,
  CardRoundId,
  ConsumptionId,
  DurableEvidence,
  InputBatchId,
  PassageId,
} from './identity.ts'
import type { TruncationSource } from '@omne-harness/model-contract'
import type { LoopAct, LoopSlot, LoopVerdict } from './loop-act.ts'
import type { Preparation } from './request.ts'
import type { CompactionTaskIdentity } from './compaction.ts'
import type { LoopFailure, LoopFailureCause, LoopOutcome } from './loop-outcome.ts'
import type { LoopAttendance } from './loop-unattended.ts'
import type { ConsumerRef } from './identity.ts'

export type CallNo = number

export type LoopData =
  | null
  | boolean
  | number
  | string
  | readonly LoopData[]
  | Readonly<{ [key: string]: LoopData }>

export type LoopClosing = 'custody' | 'withdraw'

type PinnedTerms = Readonly<{ attendance: LoopAttendance; closing: LoopClosing }>

export type LoopAdoptionPin =
  | (Readonly<{ name: string; version: string }> & PinnedTerms)
  | (Readonly<{ digest: string }> & PinnedTerms)

export const LOOP_NAMED_COMMANDS = [
  'chat',
  'decide',
  'generate',
  'embed',
  'rerank',
  'live',
] as const
export type LoopNamedCommand = (typeof LOOP_NAMED_COMMANDS)[number]

export type LoopIssueTarget =
  | Readonly<{ kind: 'model'; action: ActionId; named?: LoopNamedCommand }>
  | Readonly<{ kind: 'tool'; tool: string; action: ActionId }>
  | Readonly<{ kind: 'compact'; action: ActionId }>

export type LoopReadFrom = 'runtime_context' | 'media'

export type LoopActTarget = Readonly<{ kind: 'act'; actions: readonly ActionId[] }>

export type LoopReadTarget = Readonly<{ kind: 'read'; from: LoopReadFrom; action: ActionId }>

export type LoopLiveTarget = Readonly<{
  kind: 'live'
  act: 'say' | 'end' | 'relay'
  action: ActionId
}>

/** Asked and answered at once, never issued: a read has no effect; Model knows a say or an end again by its identity. */
export type LoopAtOnceTarget = LoopReadTarget | LoopLiveTarget

export type LoopEffectTarget = LoopIssueTarget | LoopActTarget | LoopAtOnceTarget

export type LoopFinishTarget = Readonly<{
  kind: 'finish'
  outcome: Readonly<{ kind: 'complete' }> | Readonly<{ kind: 'fail'; failure: LoopFailure }>
  vetoable?: true
}>

export type LoopDroppedBlock =
  | Readonly<{ kind: 'text' | 'thinking' | 'voice' }>
  | Readonly<{ kind: 'tool-call'; name: string }>

export type LoopCutSource = TruncationSource | 'stream-broken'

export type LoopAnswer =
  | Readonly<{ kind: 'received'; consumption: ConsumptionId }>
  | Readonly<{
      kind: 'truncated'
      consumption: ConsumptionId
      source: LoopCutSource
      dropped: readonly LoopDroppedBlock[]
      nothingKept?: true
    }>
  /** A model reply received whose admission rejected it: the result stays, the reply is not in the history. */
  | Readonly<{ kind: 'rejected'; consumption: ConsumptionId; reason: string }>
  | Readonly<{ kind: 'inline'; value: LoopData }>
  | Readonly<{ kind: 'slots' }>
  /** The call ends the execution as failed: a model unavailable, a request that cannot fit, a compaction that failed. */
  | Readonly<{
      kind: 'failed'
      consumption: ConsumptionId | null
      cause: LoopFailureCause
      diagnostic: string
    }>
  | Readonly<{ kind: 'handed-off'; consumption: ConsumptionId; diagnostic: string }>

export type NeededCompaction = Extract<Preparation, { kind: 'needs-compaction' }>

export type LoopCompactionTask = Readonly<{
  task: CompactionTaskIdentity
  consumption: ConsumptionId
  consumer: ConsumerRef
}>

export const LOOP_CARD_CLOSINGS = [
  'invalidated',
  'superseded',
  'refused',
  'cancelled',
  'released',
  'withdrawn',
] as const
export type LoopCardClosing = (typeof LOOP_CARD_CLOSINGS)[number]

/** Agent's points: a pass at one hangs under the call it serves (0 is the execution itself) and takes no call number. */
export const AGENT_POINTS = [
  'execution_started',
  'before_model_call',
  'after_model_call',
  'before_action',
  'after_action',
  'before_terminal',
  'after_terminal',
] as const
export type AgentPoint = (typeof AGENT_POINTS)[number]
export type AgentPassOutcome = 'go' | 'veto'

export type LoopRecordEntry =
  | Readonly<{ kind: 'adopted'; adoption: LoopAdoptionPin }>
  | Readonly<{ kind: 'taken'; call: CallNo; batch: InputBatchId }>
  /** A call to the outside as the decider asked it, written before admission is asked. */
  | Readonly<{ kind: 'asked'; call: CallNo; target: LoopEffectTarget; request: LoopData }>
  | Readonly<{ kind: 'issued'; call: CallNo; target: LoopIssueTarget | LoopFinishTarget }>
  | Readonly<{
      kind: 'blocked'
      call: CallNo
      target: LoopIssueTarget | LoopReadTarget
      by: string
      reason: string
    }>
  | Readonly<{
      kind: 'pass-opened'
      call: CallNo
      point: string
      object: LoopData
      chain: readonly string[]
    }>
  | Readonly<{ kind: 'member'; call: CallNo; index: number; conclusion: LoopData }>
  /** The decider withdraws call `of`, still waited on, at a call of its own. */
  | Readonly<{ kind: 'withdrawing'; call: CallNo; of: CallNo }>
  | Readonly<{
      kind: 'agent-pass'
      call: number
      point: AgentPoint
      action: ActionId | null
      chain: readonly string[]
    }>
  | Readonly<{
      kind: 'agent-member'
      call: number
      point: AgentPoint
      action: ActionId | null
      index: number
      conclusion: LoopData
    }>
  | Readonly<{
      kind: 'agent-passed'
      call: number
      point: AgentPoint
      action: ActionId | null
      outcome: AgentPassOutcome
      effect: LoopData
    }>
  | Readonly<{
      kind: 'reminded'
      call: number
      point: string
      action: ActionId | null
      index: number
    }>
  | Readonly<{ kind: 'truncation-reminded'; call: CallNo }>
  | Readonly<{ kind: 'again-reminded'; call: CallNo }>
  | Readonly<{ kind: 'judged'; call: CallNo; action: ActionId; verdict: LoopVerdict }>
  | Readonly<{
      kind: 'nested-asked'
      call: CallNo
      parent: ActionId
      ordinal: number
      request: LoopData
    }>
  | Readonly<{
      kind: 'nested-judged'
      call: CallNo
      parent: ActionId
      ordinal: number
      verdict: LoopVerdict
    }>
  | Readonly<{
      kind: 'member-asked'
      call: CallNo
      action: ActionId
      use: 'run' | 'judge'
      request: LoopData
    }>
  | Readonly<{ kind: 'sent'; call: CallNo; action: ActionId; untilMs?: number }>
  | Readonly<{ kind: 'slot'; call: CallNo; action: ActionId; slot: LoopSlot }>
  | Readonly<{ kind: 'said'; call: CallNo; action: ActionId }>
  | Readonly<{
      kind: 'card-opened'
      call: number
      action: ActionId | null
      point: string
      passage: PassageId
      round: CardRoundId
      request: LoopData
    }>
  | Readonly<{ kind: 'card-presented'; round: CardRoundId; cards: readonly DurableEvidence[] }>
  | Readonly<{ kind: 'card-answered'; round: CardRoundId; answer: LoopData }>
  | Readonly<{
      kind: 'card-closed'
      round: CardRoundId
      why: Exclude<LoopCardClosing, 'released'>
    }>
  | Readonly<{
      kind: 'card-closed'
      round: CardRoundId
      why: 'released'
      control: AgentOperationId
    }>
  | Readonly<{ kind: 'fed'; call: CallNo; answer: LoopAnswer }>
  | Readonly<{ kind: 'live-ended'; call: CallNo }>
  | Readonly<{ kind: 'stopping'; call: CallNo; action: ActionId }>
  | Readonly<{ kind: 'compaction-needed'; call: CallNo; preparation: NeededCompaction }>
  | Readonly<{ kind: 'compacting'; call: CallNo; task: LoopCompactionTask }>
  | Readonly<{ kind: 'compacted'; call: CallNo; transition: DurableEvidence }>
  | Readonly<{
      kind: 'custody'
      call: CallNo
      action: ActionId | null
      why: 'background' | 'cancel'
    }>
  | Readonly<{ kind: 'cancelled'; control: AgentOperationId }>
  | Readonly<{ kind: 'finished'; outcome: LoopOutcome; standing: LoopFinalStanding }>
  | Readonly<{
      kind: 'voided'
      call: CallNo
      action: ActionId
      cause: 'not-accepted' | 'lost'
      again: ActionId | null
      basis: DurableEvidence
    }>

type CallOpening =
  | Extract<LoopRecordEntry, { kind: 'taken' | 'asked' }>
  | (Extract<LoopRecordEntry, { kind: 'issued' | 'blocked' }> & Readonly<{ request?: LoopData }>)
type CallSettling = Readonly<{ fed: boolean; held: boolean }>

export type LoopCall =
  | (CallOpening & CallSettling)
  | (Readonly<{ kind: 'withdrawal'; call: CallNo; of: CallNo }> & CallSettling)
  | (Readonly<{
      kind: 'pass'
      call: CallNo
      point: string
      object: LoopData
      chain: readonly string[]
    }> &
      CallSettling &
      Readonly<{ members: number; reminded: readonly number[] }>)

export type LoopNested = Readonly<{
  call: CallNo
  parent: ActionId
  ordinal: number
  action: ActionId
  verdict: LoopVerdict | null
}>

export type LoopCardState = 'opened' | 'presented' | 'answered' | 'closed'

export type LoopCard = Readonly<{
  call: number
  action: ActionId | null
  point: string
  passage: PassageId
  round: CardRoundId
  state: LoopCardState
  closing: LoopCardClosing | null
  cards: readonly DurableEvidence[]
}>

export type LoopRecordState =
  | Readonly<{ kind: 'open' }>
  | Readonly<{ kind: 'cancelled'; control: AgentOperationId }>
  | Readonly<{ kind: 'finished'; outcome: LoopOutcome; standing: LoopFinalStanding }>

export type LoopCallAnswer =
  | Readonly<{ kind: 'heard'; value: LoopData }>
  | Readonly<{ kind: 'withdrawn' }>

export type LoopExitCount = Readonly<{ node: string; exit: string; to: string; times: number }>
export type LoopShareCount = Readonly<{
  node: string
  returned: number
  raised: number
  withdrawn: number
}>
export type LoopStopCount = Readonly<{ node: string; times: number }>
export type LoopFinalStanding = Readonly<{
  exits: readonly LoopExitCount[]
  shares: readonly LoopShareCount[]
  stopped: readonly LoopStopCount[]
}>

export type AgentPass = Readonly<{
  call: number
  point: AgentPoint
  action: ActionId | null
  chain: readonly string[]
  members: number
  outcome: AgentPassOutcome | null
  effect: LoopData | null
  reminded: readonly number[]
}>

export type LoopCut = Readonly<{
  call: CallNo
  source: LoopCutSource
  dropped: readonly LoopDroppedBlock[]
  nothingKept?: true
  reminded: boolean
}>

export type LoopCompaction = Readonly<{
  call: CallNo
  preparation: NeededCompaction
  compact: CallNo | null
  task: LoopCompactionTask | null
  transition: DurableEvidence | null
}>

export type LoopRecordView = Readonly<{
  adoption: LoopAdoptionPin
  calls: readonly LoopCall[]
  passes: readonly AgentPass[]
  acts: readonly LoopAct[]
  cards: readonly LoopCard[]
  compactions: readonly LoopCompaction[]
  nested: readonly LoopNested[]
  cuts: readonly LoopCut[]
  fed: readonly CallNo[]
  openLive: readonly CallNo[]
  voided: readonly Pick<Extract<LoopRecordEntry, { kind: 'voided' }>, 'call' | 'action' | 'cause'>[]
  stopping: readonly ActionId[]
  state: LoopRecordState
  length: number
}>

export type LoopObligation =
  | Readonly<{ call: CallNo; kind: 'model' | 'tool' | 'compact' | 'act'; action: ActionId }>
  | Readonly<{ call: CallNo; kind: 'pass' }>
  | Readonly<{ call: number; kind: 'card'; round: CardRoundId }>

export type LoopHumanWait = Readonly<{
  call: number
  action: ActionId | null
  point: string
  passage: PassageId
  round: CardRoundId
  cards: readonly DurableEvidence[]
}>

export const NEEDS_COMPACTION = 'needs-compaction'
