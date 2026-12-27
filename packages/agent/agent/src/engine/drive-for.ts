import type {
  Access,
  Adoption,
  AgentExecutionId,
  Authority,
  CompactionProviderBinding,
  DurableEvidence,
  Failure,
  LoopAttendance,
  LoopFailure,
} from '@omne-harness/agent-contract'
import type { AgentConfiguration } from '../construction.ts'
import type { AgentMeasurer } from '../measure.ts'
import type { NestedRequest } from '../nested.ts'
import type { DrivenLoop } from './drive.ts'

/** What one drive is made for: an execution, by whom, in which loop and within which bounds. */
export type DriveFor<P> = Readonly<{
  access: Access<P>
  execution: AgentExecutionId
  authority: Authority
  scope: DurableEvidence
  definition: Adoption
  jointCommits: AgentConfiguration['jointCommits']
  loop: DrivenLoop
  attendance: LoopAttendance
  closes: boolean
  backoffMs: number
  brokenReplyDelaysMs: readonly number[]
  callLimit: number
  transitionLimit: number
  compactionProvider: CompactionProviderBinding
  delaysMs: readonly number[]
  toolConcurrency: number
  nested: () => readonly NestedRequest[]
  endedFailed: (failure: LoopFailure) => void
  waiting: (failure: Extract<Failure, { kind: 'unavailable' }>, calls: number) => void
  stood: () => void
  measurer: AgentMeasurer
}>
