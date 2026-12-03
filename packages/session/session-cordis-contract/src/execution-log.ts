import type { TenantId } from '@omne-harness/legal-identity'

export type SessionExecutionLogOpened =
  | Readonly<{ kind: 'opened' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type SessionExecutionLogUnsettled =
  | Readonly<{ kind: 'read'; executions: readonly string[] }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export interface SessionExecutionLog {
  openTenant(tenant: TenantId): Promise<SessionExecutionLogOpened>
  /** The executions of a session whose record is not settled, ended or not. */
  unsettled(tenant: TenantId, session: string): Promise<SessionExecutionLogUnsettled>
}
