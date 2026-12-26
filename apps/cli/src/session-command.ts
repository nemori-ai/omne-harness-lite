import type { TenantId } from '@omne-harness/public-contract'
import type { Option } from './command-support.ts'
import type { CallResult, Link } from './link.ts'
import type { Refused } from './mention-option.ts'
import type { RequestEcho } from './report.ts'

export interface SessionContext {
  readonly newId: () => string
}

export type Stop = Readonly<{ usage: string }> | Readonly<{ local: string }> | Refused

export type Built = {
  readonly send: (link: Link) => Promise<CallResult | Stop | undefined>
  readonly echo: RequestEcho
  readonly note?: (result: CallResult) => string | null
}

export interface SessionCommandBase<Parsed> {
  readonly name: string
  readonly accepted: readonly string[]
  readonly required: readonly string[]
  readonly switches?: readonly string[]
  readonly repeatable?: readonly string[]
  readonly parse: (
    values: Option,
    lists: ReadonlyMap<string, readonly string[]>,
  ) => Parsed | undefined
}

export interface CreatingCommand<Parsed> extends SessionCommandBase<Parsed> {
  readonly kind: 'creating'
  readonly build: (parsed: Parsed, context: SessionContext & { loginTenant: TenantId }) => Built
}

export interface ExistingCommand<Parsed> extends SessionCommandBase<Parsed> {
  readonly kind: 'existing'
  readonly target: (parsed: Parsed) => {
    readonly session: string
    readonly tenant: TenantId | undefined
  }
  readonly build: (parsed: Parsed, context: SessionContext & { owner: TenantId }) => Built
}

export interface TenantCommand<Parsed> extends SessionCommandBase<Parsed> {
  readonly kind: 'tenant'
  readonly tenant: (parsed: Parsed) => TenantId | undefined
  readonly build: (parsed: Parsed, context: SessionContext & { tenant: TenantId }) => Built
}

export type SessionCommand<Parsed> =
  | CreatingCommand<Parsed>
  | ExistingCommand<Parsed>
  | TenantCommand<Parsed>
