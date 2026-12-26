import type { GoalRecord, GoalRefusal, JobAwaited, Outcome } from '@omne-harness/goal-contract'
import type { ScheduleAgentSessionPlan } from '@omne-harness/schedule-contract'

type At = Readonly<{ tenant: string; session: string }>
export type Read<T> = Readonly<{ kind: 'read'; value: T }> | Readonly<{ kind: 'unavailable' }>

type NewSession = Extract<ScheduleAgentSessionPlan, { mode: 'new' }>
/** What a Job fixes of the session it creates: its selected resource is the workspace, or the DRB `drb` names; `parent` is the master session the work returns to, whose child it is (null: a main session). The assembly adds what the definition and the release fix. */
export type CreationOfJob = Readonly<{
  agent: string
  modes: NewSession['modes']
  workspace: NewSession['workspace']
  drb: string | null
  carried: readonly string[]
  parent: string | null
}>

export type Created =
  | Readonly<{ kind: 'created' }>
  | Readonly<{ kind: 'refused'; recoverable: boolean; reason: string }>
  | Readonly<{ kind: 'unknown' }>

/** Where the work of a session stands. `line` names it, whichever of its sessions was asked about. `quiet`: no run is going and none is to come by itself. `usable`: it still takes work. */
export type SessionStanding = Readonly<{
  line: string
  usable: boolean
  quiet: boolean
  run: string | null
  adopted: Readonly<{ name: string; version: string }>
}>

/** Where work began: the session whose history holds it, the position to read after, null at the start of that history, and the first run begun after it. */
export type RoundOfWork = Readonly<{ session: string; after: string | null; run: string | null }>
/** The calls of Session and Goal a Job makes as the system principal of schedule: only on the sessions it created, and it owns the goal it sets. */
export type SessionCalls = Readonly<{
  definition(input: Readonly<{ tenant: string; agent: string }>): Promise<Read<boolean>>
  /** Whether a new session of the tenant can select this DRB now: null when it can, else why not. */
  selectable(input: Readonly<{ tenant: string; drb: string }>): Promise<Read<string | null>>
  workspace?(
    input: Readonly<{ tenant: string; workspace: NonNullable<NewSession['workspace']> }>,
  ): Promise<Read<string | null>>
  create(input: At & Readonly<{ operation: string; creation: CreationOfJob }>): Promise<Created>
  standing(input: At): Promise<Read<SessionStanding | null>>
  stop(
    input: At & Readonly<{ request: string; urgency: 'graceful' | 'forced' }>,
  ): Promise<'stopped' | 'asked' | 'later'>
  roundAfter(input: Readonly<{ tenant: string; moment: string }>): Promise<Read<RoundOfWork>>
  /** Whether the run going now was opened by the goal's own start reminder of this request; null when no run is going. */
  opened(input: At & Readonly<{ request: string }>): Promise<Read<boolean | null>>
}>

type Goal<T> = Promise<Outcome<T, GoalRefusal>>
export type GoalCalls = Readonly<{
  read(at: At): Goal<GoalRecord | null>
  set(
    at: At &
      Readonly<{
        operation: string
        by: string
        draft: unknown
        priorContext?: string | null | undefined
      }>,
  ): Goal<GoalRecord>
  command(at: At & Readonly<{ command: 'cancel' | 'abort' }>): Goal<GoalRecord | null>
  rules(input: Readonly<{ tenant: string }>): Promise<Read<JobRules>>
  priorContext?(
    input: Readonly<{ tenant: string; scheduleId: string; jobId: string }>,
  ): Promise<Read<string | null>>
}>
export type JobRules = Readonly<{ maxExaminations: number; job: JobAwaited }>

export type ExecutorCalls = Readonly<{ sessions: SessionCalls; goals: GoalCalls }>
