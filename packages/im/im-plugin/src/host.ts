import type { Context } from '@deepseek-ai/cordis'
import type { AccessIdentity } from '@omne-harness/access-cordis-contract'
import type { TenantManagement } from '@omne-harness/assets'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Bindings, Cards } from '@omne-harness/im-cards'
import type { HeldAccounts, ImLocalOptions, Timers } from '@omne-harness/im-local'
import type { NotificationSending, SourceName } from '@omne-harness/notification-contract'
import type { WorkPort } from '@omne-harness/session-contract'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'

export type Call = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>
export type ImEvent = Readonly<{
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
/** What the IM needs of the application it runs in and no public service gives. The application answers each where it lists this plugin; every answer is taken at each use. */
export type ImHost = Readonly<{
  needs: readonly string[]
  system(ctx: Context): unknown
  /** Where the register of each tenant is stored, under one combination of these participants. */
  storage(
    ctx: Context,
    given: Readonly<{ participants: readonly string[]; report(tenant: string, why: string): void }>,
  ): Omit<ImLocalOptions['sql'], 'storage'>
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
  accounts(ctx: Context): HeldAccounts
  /** The assets of a tenant as somebody who acts for it sees them. One that nothing was ever written for holds nothing. */
  assets(ctx: Context): Pick<TenantManagement<unknown>, 'describe'> | undefined
  bindings(ctx: Context): Bindings
  /** The cards that wait for the person. An answer from there is signed for by the application, and only for whoever is bound at that moment. */
  cards(ctx: Context): Cards
  /** Resolves when what was written may be relied on outside. */
  beforeOutbound(ctx: Context): () => Promise<void>
  actForMember(ctx: Context): AccessIdentity['actFor']
  /** This call as Tool names it, so that made again it is the same one. */
  referenceOf(call: Call): string | undefined
  callerOf(
    ctx: Context,
    call: Readonly<{ principal: unknown; tenant: TenantId }>,
  ): Promise<Readonly<{ tenant: string; session: string }> | undefined>
  holdCall(ctx: Context, call: CallAccess<unknown>, scope: ToolExecutionScope): ToolExecutionScope
  tell(
    sending: NotificationSending | undefined,
    event: ImEvent,
  ): Promise<Readonly<{ kind: 'taken' | 'refused' | 'unavailable' | 'unknown' }>>
}>
