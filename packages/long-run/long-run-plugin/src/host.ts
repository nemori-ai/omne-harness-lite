import type { Context } from '@deepseek-ai/cordis'
import type { AccessIdentity } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { LongRunCheck } from '@omne-harness/long-run-check'
import type { LiftAllowed } from '@omne-harness/long-run'
import type { Lifted } from '@omne-harness/long-run-contract'
import type { LongRunLocalOptions, Timers } from '@omne-harness/long-run-local'
import type { ChangedIn } from '@omne-harness/long-run-session'
import type { NotificationSending, SourceName } from '@omne-harness/notification-contract'
import type { SessionWorkPrincipals, WorkPort } from '@omne-harness/session-contract'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

export type WhoAsks =
  | Readonly<{ kind: 'session'; session: string }>
  | Readonly<{ kind: 'system'; component: string }>
  | Readonly<{ kind: 'person' | 'nobody' | 'unavailable' }>
export type Call = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>
export type StuckEvent = Readonly<{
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

/** What long runs need of the application they run in and no public service gives. The application answers each where it lists this plugin; every answer is taken at each use. */
export type LongRunHost = Readonly<{
  needs: readonly string[]
  whoAsks(ctx: Context, subject: unknown, tenant: TenantId): Promise<WhoAsks>
  /** The system principal of long runs. */
  system(ctx: Context): unknown
  workPrincipals(ctx: Context): SessionWorkPrincipals<unknown> | undefined
  /** Where the books of each tenant are stored, under one combination of these participants. */
  storage(
    ctx: Context,
    given: Readonly<{ participants: readonly string[]; report(tenant: string, why: string): void }>,
  ): Omit<LongRunLocalOptions['sql'], 'storage'>
  /** Work of a tenant that one process of the deployment does, put under this name. An effect of the caller. */
  tenantJob(
    ctx: Context,
    name: string,
    run: (tenant: string) => void,
  ): Readonly<{ owns(tenant: string): Promise<boolean> }>
  elsewhere(
    ctx: Context,
    heard: Readonly<{ name: string; participants: readonly string[] }>,
    told: (tenant: string) => void,
  ): void
  clock(ctx: Context): Readonly<{
    now(): string
    timers: Timers
    wait(ms: number): Promise<void>
  }>
  work(ctx: Context, principal: unknown): WorkPort
  readonly changedIn: ChangedIn
  /** The call as its session names what a person released: handed back to `lift`, and read by nobody else. */
  releasedBy(call: Call): string
  /** Takes the limit off the handoffs of a session: a person set it so themselves, or released that call. */
  lift(
    ctx: Context,
    asked: Readonly<{ tenant: TenantId; session: string; allowed: LiftAllowed }>,
  ): Promise<Lifted>
  actForMember(ctx: Context): AccessIdentity['actFor']
  referenceOf(call: Call): string | undefined
  stopCall(
    ctx: Context,
    call: Readonly<{ tenant: TenantId; session: string; reference: string }>,
  ): Promise<'closed' | 'unknown'>
  callerOf(
    ctx: Context,
    call: Readonly<{ principal: unknown; tenant: TenantId }>,
  ): Promise<Readonly<{ tenant: string; session: string }> | undefined>
  holdCall(ctx: Context, call: CallAccess<unknown>, scope: ToolExecutionScope): ToolExecutionScope
  extend(ctx: Context, name: string, check: LongRunCheck<unknown>): void
  conversationOf(ctx: Context, tenant: string, session: string): Promise<string>
  tell(
    sending: NotificationSending | undefined,
    event: StuckEvent,
  ): Promise<Readonly<{ kind: 'taken' | 'refused' | 'unavailable' | 'unknown' }>>
}>
