import type { CriterionId, ExitId } from './body.ts'
import type { JudgeModel } from './judge/material.ts'
import type { CardBase, CardRefusal, GoalRecord } from './record.ts'
import type { Refusal } from './transition.ts'
import type { BodyIssue } from './validate.ts'

export type Outcome<T, R> =
  | Readonly<{ kind: 'done'; value: T; recalled: boolean }>
  | Readonly<{ kind: 'refused'; reason: R }>
  | Readonly<{ kind: 'basis-unavailable'; said?: string; lasting?: boolean }>
  | Readonly<{ kind: 'unknown' }>

export type GoalCaller = Readonly<{ tenant: string; subject: unknown }>

export type Proposal =
  | Readonly<{ kind: 'set'; draft: unknown }>
  /** `goesOn`: said directly, a paused goal goes on with the revision, in the same write. */
  | Readonly<{ kind: 'revise'; changes: unknown; goesOn?: boolean }>

export type GoalRefusal =
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'no-such-session' }>
  | Readonly<{ kind: 'no-such-card' }>
  | Readonly<{ kind: 'invalid'; issues: readonly BodyIssue[] }>
  | Readonly<{ kind: 'state'; reason: Refusal }>
  | Readonly<{ kind: 'another-goal' }>
  | Readonly<{ kind: 'card'; reason: CardRefusal }>
  | Readonly<{ kind: 'differs' }>

export type GoalCommand =
  | Readonly<{ kind: 'pause' | 'resume' | 'cancel' | 'abort' }>
  | Readonly<{ kind: 'settle-by-exit'; exit: ExitId }>
  | Readonly<{ kind: 'attest'; criterion: CriterionId; holds: boolean; note: string | null }>

/** What a confirmation card of this proposal shows and is drafted against. Nothing is written by proposing. */
export type Proposed = Readonly<{
  kind: Proposal['kind']
  rendered: string
  digest: string
  base: CardBase
  /** What a revision changes, by number; `purpose` and `method` by name. Empty for a new goal. */
  changed: readonly string[]
}>

export type DirectWrite = Readonly<{
  session: string
  operation: string
  proposal: Proposal
  words: string | null
  draftedBy: 'person' | 'creator' | 'agent'
  by: string
  priorContext?: string | null | undefined
}>

export type Check = Readonly<{
  session: string
  execution: string
  call: string
  candidate: 'complete' | 'failed'
}>
export type CheckAnswer =
  | Readonly<{ kind: 'pass' }>
  | Readonly<{ kind: 'continue' }>
  | Readonly<{ kind: 'tell'; note: string }>

export interface Goals {
  read(caller: GoalCaller, session: string): Promise<Outcome<GoalRecord | null, GoalRefusal>>
  write(caller: GoalCaller, input: DirectWrite): Promise<Outcome<GoalRecord, GoalRefusal>>
  command(
    caller: GoalCaller,
    input: Readonly<{ session: string; command: GoalCommand; generation?: number }>,
  ): Promise<Outcome<GoalRecord | null, GoalRefusal>>
  propose(
    caller: GoalCaller,
    input: Readonly<{
      session: string
      proposal: Proposal
      asks?: Readonly<{ card: string; reference: string }>
    }>,
  ): Promise<Outcome<Proposed, GoalRefusal>>
  /** Writes the proposal on the standing of an answered card. The card is read from its owner, not taken from the caller. */
  confirm(
    caller: GoalCaller,
    input: Readonly<{ session: string; card: string; proposal: Proposal }>,
  ): Promise<Outcome<GoalRecord, GoalRefusal>>
  track(
    caller: GoalCaller,
    input: Readonly<{ session: string; patch: unknown }>,
  ): Promise<Outcome<GoalRecord, GoalRefusal>>
  brief(
    caller: GoalCaller,
    input: Readonly<{ examiner: string }>,
  ): Promise<Outcome<string, GoalRefusal>>
  submit(
    caller: GoalCaller,
    input: Readonly<{ examiner: string; submission: unknown }>,
  ): Promise<Outcome<Taken, GoalRefusal>>
  examines(
    caller: GoalCaller,
    input: Readonly<{ examiner: string }>,
  ): Promise<Outcome<boolean, GoalRefusal>>
  judgeOf(
    caller: GoalCaller,
    input: Readonly<{ session: string }>,
  ): Promise<Outcome<JudgeModel | null, GoalRefusal>>
  chooseJudge(
    caller: GoalCaller,
    input: Readonly<{ session: string; model: unknown }>,
  ): Promise<Outcome<JudgeModel | null, GoalRefusal>>
}
export type Taken = Readonly<{ taken: 'counted' | 'stale' | 'repeat' }>

export interface GoalChecking {
  observe(caller: GoalCaller, check: Check): Promise<Outcome<CheckAnswer, GoalRefusal>>
  reran(
    caller: GoalCaller,
    input: Readonly<{ session: string; request: string; results: unknown }>,
  ): Promise<Outcome<Readonly<{ examine: readonly CriterionId[] }>, GoalRefusal>>
  compacted(caller: GoalCaller, session: string): Promise<Outcome<string | null, GoalRefusal>>
  /** What the agent is told as a round begins: the goal in progress, when this is the first round after the work was handed on to a new context. */
  begun(caller: GoalCaller, session: string): Promise<Outcome<string | null, GoalRefusal>>
}

export type GoalStandings = Readonly<{
  drives: readonly string[]
  examiners: readonly string[]
}>

export type WorkWithGoals = Readonly<{ examines: boolean; has: boolean }>

export interface GoalStanding {
  of(
    tenant: string,
    session: string,
  ): Promise<Readonly<{ kind: 'read'; value: WorkWithGoals }> | Readonly<{ kind: 'unavailable' }>>
  standings(
    tenant: string,
  ): Promise<Readonly<{ kind: 'read'; value: GoalStandings }> | Readonly<{ kind: 'unavailable' }>>
}

export interface GoalReconciling {
  /** Hands over what a tenant's goals still owe their sessions. Safe to call at any time, any number of times. */
  reconcile(tenant: string): Promise<void>
  look(tenant: string, session?: string): Promise<void>
}
