import type { Context } from '@deepseek-ai/cordis'
import type { GuardianPorts } from '@omne-harness/guardian'
import type { ReviewsSqlOptions } from '@omne-harness/guardian-local'
import type { CameFrom } from '@omne-harness/guardian-session'
import type { TenantId } from '@omne-harness/legal-identity'
import type { SessionId, SessionWorkPrincipals } from '@omne-harness/session-contract'
import type { SettingDefinitions } from '@omne-harness/settings'

export type SessionAt = Readonly<{ tenant: TenantId; session: SessionId }>
/** What a command line comes to, as whoever knows the tools and the files finds it. */
export type RunsWhat = Readonly<{
  /** The scripts it runs, by their whole path and as the command names them. `text` null: not read, or not to its end. */
  scripts: readonly Readonly<{ path: string; named: string; text: string | null }>[]
  /** The names in it that stand for an address. `address` null: it could not be told. */
  addresses: readonly Readonly<{ name: string; address: string | null }>[]
  committing?: readonly string[]
}>

/** What reviews need of the application they run in and no public service gives. Every answer is taken at each use. */
export type GuardianHost = Readonly<{
  needs: readonly string[]
  workPrincipals(ctx: Context): SessionWorkPrincipals<unknown> | undefined
  /** Where the reviews of each tenant are stored, under one combination of these participants. */
  storage(
    ctx: Context,
    given: Readonly<{ participants: readonly string[]; report(tenant: string, why: string): void }>,
  ): Omit<ReviewsSqlOptions, 'storage'>
  settingBasis(ctx: Context, tenant: string, definition: SettingDefinitions): Promise<unknown>
  /** `now` in whole milliseconds; `local` as the person reads a clock. `after` counts only while this computer is awake. */
  clock(
    ctx: Context,
  ): GuardianPorts['clock'] & Readonly<{ local(): string; wait(ms: number): Promise<void> }>
  /** Null: it cannot be told now. */
  cameFrom(ctx: Context, at: SessionAt): Promise<CameFrom | null>
  /** `cwd`: where the call says it runs, where it does. */
  runsWhat(ctx: Context, at: SessionAt, script: string, cwd?: string): Promise<RunsWhat>
}>
