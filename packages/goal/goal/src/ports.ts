import type {
  AnsweredCard,
  Criterion,
  GoalCaller,
  GoalLineId,
  JobAwaited,
  JudgeConfig,
  JudgeModel,
  JudgeReply,
  JudgeRequest,
  ObservedCall,
} from '@omne-harness/goal-contract'
import type { WorkLine, WorkSession } from './lines-port.ts'

export type GoalAction =
  | 'read'
  | 'propose'
  | 'confirm'
  | 'track'
  | 'observe'
  | 'brief'
  | 'submit'
  | 'rerun'
  | 'set'
  | 'revise'
  | 'pause'
  | 'resume'
  | 'cancel'
  | 'abort'
  | 'settle-by-exit'
  | 'choose-judge'
/** `permitted-as-its-work`: it is the work of this session that asks, and it has a goal only while the work goes on there. */
export type AuthorityAnswer = 'permitted' | 'permitted-as-its-work' | 'denied' | 'unavailable'

export interface GoalAuthority {
  /** Whether this caller may do this to the goal of this session now. Asked on every operation, never cached. */
  decide(caller: GoalCaller, session: string, action: GoalAction): Promise<AuthorityAnswer>
}

export async function ask(
  authority: GoalAuthority,
  caller: GoalCaller,
  session: string,
  action: GoalAction,
): Promise<AuthorityAnswer> {
  try {
    return await authority.decide(caller, session, action)
  } catch {
    return 'unavailable'
  }
}

export type PortRead<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

export interface GoalCards {
  answered(tenant: string, session: string, card: string): Promise<PortRead<AnsweredCard | null>>
}

export type CitedCall = Readonly<{ given: string; ref: string }>
export interface GoalCalls {
  /** Of these references, the ones that name a tool call made on this line since that moment. An id alone means a call of the session that goes on with the work. */
  cited(
    tenant: string,
    work: WorkLine,
    refs: readonly string[],
    since: string,
  ): Promise<PortRead<readonly CitedCall[]>>
}

/** `line`: whose batch it is, however often the work changed its session. `beside`: the session the work is in now. */
export type BatchToHand = Readonly<{
  line: GoalLineId
  beside: WorkSession
  request: string
  examiner: string | null
  where: string | null
  brief: string
  criteria: readonly Readonly<{ id: string; evidence: Criterion['evidence'] }>[]
}>
export type HandAnswer =
  | Readonly<{ kind: 'handed'; examiner: string }>
  | Readonly<{ kind: 'taking' }>
  | Readonly<{ kind: 'unknown' }>
  | Readonly<{ kind: 'refused'; detail?: string }>

export interface GoalExamining {
  hand(tenant: string, batch: BatchToHand): Promise<HandAnswer>
  calls(
    tenant: string,
    examiner: string,
    request: string,
  ): Promise<PortRead<readonly ObservedCall[]>>
  ended(tenant: string, batch: BatchOut): Promise<'going' | 'ended' | 'unknown'>
  cancel(tenant: string, batch: BatchOut): Promise<void>
  close(tenant: string, examiner: string): Promise<void>
}
export type BatchOut = Readonly<{ line: GoalLineId; examiner: string | null; request: string }>

export interface GoalHistory {
  /** The answered tool calls of a line of work since that moment, over every session it went through; what a session did after it handed the work on is none of them. */
  calls(tenant: string, work: WorkLine, since: string): Promise<PortRead<readonly ObservedCall[]>>
  said(tenant: string, work: WorkLine, since: string): Promise<PortRead<string | null>>
}

export type DecisionAsk = Readonly<{
  caller: GoalCaller
  session: WorkSession
  identity: string
  model: string
  request: JudgeRequest
}>

export interface GoalDecisions {
  ask(input: DecisionAsk): Promise<JudgeReply>
}

export type ExaminationRules = Readonly<{ maxExaminations: number; job: JobAwaited }>

export interface GoalJudging {
  config(tenant: string, session: string, chosen: JudgeModel | null): Promise<PortRead<JudgeConfig>>
  examination(tenant: string): Promise<PortRead<ExaminationRules>>
}

export interface Clock {
  now(): string
}

/** Told after a write of the goal of a line of work stood. Whoever listens reads the goal again: nothing of it is carried here. */
export interface GoalChanges {
  changed(tenant: string, line: GoalLineId): void
}

export interface ReconcileHints {
  wake(tenant: string): void
}
