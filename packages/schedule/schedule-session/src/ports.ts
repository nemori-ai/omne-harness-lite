import type { ScheduleAgentSessionPlan, ScheduleAims } from '@omne-harness/schedule-contract'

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

/** Where the work of a session stands. `line` names it, whichever of its sessions was asked about. `quiet`: no run is going and none is to come by itself. `free`: it is quiet, and a round opened in it takes along no input that waited. `usable`: it still takes work. */
export type SessionStanding = Readonly<{
  line: string
  usable: boolean
  quiet: boolean
  free: boolean
  run: string | null
  adopted: Readonly<{ name: string; version: string }>
}>

/** Where work began: the session whose history holds it, the position to read after, null at the start of that history, and the first run begun after it. */
export type RoundOfWork = Readonly<{ session: string; after: string | null; run: string | null }>
export type RoundGoing = Readonly<{ session: string; inputs: readonly string[] }>
/** The calls of Session a Job makes as the system principal of schedule: only on the sessions it created. */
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
  roundAfter(
    input: Readonly<{ tenant: string; session: string; after: string | null }>,
  ): Promise<Read<RoundOfWork>>
  roundGoing(input: At): Promise<Read<RoundGoing | null>>
}>

export type PriorJob = Readonly<{ jobId: string; session: string }>

export type ExecutorCalls = Readonly<{
  principal: unknown
  sessions: SessionCalls
  /** Whoever can give a session an aim, taken at each use. `absent`: this deployment has nobody. `away`: it has, and it is not here now. */
  aims(): ScheduleAims | 'absent' | 'away'
  prior?(
    input: Readonly<{ tenant: string; scheduleId: string; jobId: string }>,
  ): Promise<Read<PriorJob | null>>
}>
