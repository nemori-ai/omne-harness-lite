import type { Context } from '@deepseek-ai/cordis'
import type { AccessIdentity } from '@omne-harness/access-cordis-contract'
import type { DescribeReminder, ExaminerCalls, SinceTheLast } from '@omne-harness/goal-session'
import type { GoalLocalOptions, Timers } from '@omne-harness/goal-local'
import type { TenantId } from '@omne-harness/legal-identity'
import type { NotificationSending, SourceName } from '@omne-harness/notification-contract'
import type { GoalCheck } from '@omne-harness/goal-check'
import type { ClosedCommand } from '@omne-harness/session-adapters'
import type {
  Modes,
  ResidentTool,
  SessionAccess,
  SessionCreation,
  SessionPlace,
  SessionWorkPrincipals,
  WorkPort,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import type { SettingDefinitions } from '@omne-harness/settings'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

type ExaminerCreate = Parameters<ExaminerCalls['create']>[0] &
  Readonly<{ principal: unknown; creation: SessionCreation }>
type Unavailable = Readonly<{ kind: 'unavailable' }>

export type WhoAsks =
  | Readonly<{ kind: 'session'; session: string }>
  | Readonly<{ kind: 'system'; component: string }>
  | Readonly<{ kind: 'person' | 'nobody' | 'unavailable' }>

/** What a session of an Agent definition is created with, as the definition stands now, and the modes it fixes. */
export type AgentNow = Readonly<{
  mapped: Pick<SessionCreation, 'execution' | 'entryContract' | 'initialModelSelection'> &
    Readonly<{ candidate: SessionCreation['definition']['candidate'] }>
  modes: Modes | undefined
}>
export type ModesAsked = Readonly<{
  tenant: TenantId
  session: SessionAccess<unknown>['session']
  definition: WorkSnapshot['definition']
  source: Extract<SessionCreation['modes'], { kind: 'tenant-default' }>['source']
}>

export type DecidedCard = Readonly<{
  cardId: string
  reply: Readonly<{ kind: string; optionId?: string }>
}>

export type ClosureEvent = Readonly<{
  tenant: string
  source: SourceName
  eventId: string
  type: string
  subject: string
  place: string | null
  at: string
  title: string
  body: string
  locator: Readonly<{ kind: string; ref: string }>
  named: readonly []
}>

export type TenantJob = Readonly<{ owns(tenant: string): Promise<boolean> }>

/** What goals need of the application they run in and no public service gives. The application answers each where it lists this plugin; every answer is taken at each use. */
export type GoalHost = Readonly<{
  needs: readonly string[]
  whoAsks(ctx: Context, subject: unknown, tenant: TenantId): Promise<WhoAsks>
  system(ctx: Context): unknown
  workPrincipals(ctx: Context): SessionWorkPrincipals<unknown> | undefined
  actForMember(ctx: Context): AccessIdentity['actFor']

  /** Where the goals of each tenant are stored, under one combination of these participants. */
  storage(
    ctx: Context,
    given: Readonly<{ participants: readonly string[]; report(tenant: string, why: string): void }>,
  ): Omit<GoalLocalOptions['sql'], 'storage'>
  settingBasis(ctx: Context, tenant: string, definition: SettingDefinitions): Promise<unknown>
  /** Work of a tenant that one process of the deployment does, put under this name. An effect of the caller. */
  tenantJob(ctx: Context, name: string, run: (tenant: string, gained: boolean) => void): TenantJob
  elsewhere(
    ctx: Context,
    heard: Readonly<{ name: string; participants: readonly string[] }>,
    told: (tenant: string) => void,
  ): void
  clock(ctx: Context): Readonly<{
    now(): string
    timers: Timers
    elapsed(): number
    wait(ms: number): Promise<void>
  }>
  beforeOutbound(ctx: Context): () => Promise<void>

  work(ctx: Context, principal: unknown): WorkPort
  agentNow(ctx: Context, tenant: TenantId, name: string): Promise<AgentNow | undefined>
  drivesByDefault(ctx: Context, asked: ModesAsked): Promise<boolean | undefined>
  /** What a creation carries so that the scope of its session is registered with every block it is born with. */
  initialization(input: ExaminerCreate): NonNullable<SessionCreation['initialization']>
  checkedPlace(
    ctx: Context,
    asking: Readonly<{ principal: unknown; tenant: TenantId }>,
    place: SessionPlace,
    work: WorkSnapshot,
  ): Promise<
    | Readonly<{
        kind: 'read'
        value:
          | Readonly<{ kind: 'usable'; place: SessionPlace }>
          | Readonly<{ kind: 'unusable'; detail: string }>
      }>
    | Unavailable
  >
  directoryOf(
    ctx: Context,
    asking: Readonly<{ principal: unknown; tenant: TenantId }>,
    work: WorkSnapshot,
  ): Promise<Readonly<{ kind: 'read'; value: string | null }> | Unavailable>

  readonly describeReminder: DescribeReminder
  /** What the end of the round brought into the directory of a session, and what the system ran there. */
  sinceTheLast(ctx: Context): SinceTheLast

  decidedCards(
    ctx: Context,
    access: Readonly<{ principal: unknown; tenant: TenantId; call: string }>,
  ): Promise<readonly DecidedCard[] | undefined>
  deciderOf(tenant: TenantId): string
  referenceOf(
    call: CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>,
  ): string | undefined
  stopCall(
    ctx: Context,
    call: Readonly<{ tenant: TenantId; session: string; reference: string }>,
  ): Promise<'closed' | 'unknown'>
  closedBy(
    ctx: Context,
    access: SessionAccess<unknown>,
    residents: readonly ResidentTool[],
    needs: readonly string[],
  ): Promise<readonly ClosedCommand[] | undefined>
  callerOf(
    ctx: Context,
    call: Readonly<{ principal: unknown; tenant: TenantId }>,
  ): Promise<Readonly<{ tenant: string; session: string }> | undefined>
  holdCall(ctx: Context, call: CallAccess<unknown>, scope: ToolExecutionScope): ToolExecutionScope

  extend(ctx: Context, name: string, check: GoalCheck<unknown>): void
  conversationOf(ctx: Context, tenant: string, session: string): Promise<string>
  tell(
    sending: NotificationSending | undefined,
    event: ClosureEvent,
  ): Promise<
    | Readonly<{ kind: 'taken'; ref: string }>
    | Readonly<{ kind: 'refused'; reason: string }>
    | Readonly<{ kind: 'unavailable' | 'unknown' }>
  >
}>
