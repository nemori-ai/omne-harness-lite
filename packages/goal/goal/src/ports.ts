import type {
  AnsweredCard,
  Criterion,
  GoalCaller,
  JobAwaited,
  JudgeConfig,
  JudgeModel,
  JudgeReply,
  JudgeRequest,
  ObservedCall,
} from '@omne-harness/goal-contract'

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
  | 'attest'
  | 'choose-judge'
export type AuthorityAnswer = 'permitted' | 'denied' | 'unavailable'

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
  /** Stops the call that put this card up from waiting for its answer, which closes the card. `closed`: it does not wait any more, whoever ended that; `unknown` is asked again. */
  close(tenant: string, session: string, reference: string): Promise<'closed' | 'unknown'>
}

export type CitedCall = Readonly<{ given: string; ref: string }>
export interface GoalCalls {
  /** Of these references, the ones that name a tool call of the session made since that moment. An id alone means a call of its current segment. */
  cited(
    tenant: string,
    session: string,
    refs: readonly string[],
    since: string,
  ): Promise<PortRead<readonly CitedCall[]>>
}

export type BatchToHand = Readonly<{
  session: string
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
  ended(tenant: string, batch: BatchOut): Promise<'going' | 'ended' | 'broke-off' | 'unknown'>
  cancel(tenant: string, batch: BatchOut): Promise<void>
  close(tenant: string, examiner: string): Promise<void>
}
export type BatchOut = Readonly<{ session: string; examiner: string | null; request: string }>

export interface GoalHistory {
  /** The answered tool calls of the session since that moment, over every segment of it. */
  calls(tenant: string, session: string, since: string): Promise<PortRead<readonly ObservedCall[]>>
  /** What the agent said last in the current segment. */
  said(tenant: string, session: string, since: string): Promise<PortRead<string | null>>
}

export type DecisionAsk = Readonly<{
  caller: GoalCaller
  session: string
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

/** Told after a write of the goal of a session stood. Whoever listens reads the goal again: nothing of it is carried here. */
export interface GoalChanges {
  changed(tenant: string, session: string): void
}

export interface ReconcileHints {
  wake(tenant: string): void
}
