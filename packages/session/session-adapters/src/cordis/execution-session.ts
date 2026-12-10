import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import {
  SESSION_EXECUTION_HANDLER,
  SESSION_EXECUTION_SESSION_HANDLER,
  SESSION_READ_PROTOCOL,
  readSessionExecution,
} from '@omne-harness/session-storage-sql/participants'
import type {
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'

export type ExecutionIndex = Readonly<{
  storage: SqlStorage
  tenantDomainLookup: TenantDomainLookup
  /** Given, the map is the tenant's copy: owner domains keep the index with the session. */
  sessionDomainLookup?: SessionDomainLookup
}>

export type ExecutionSessionFailure =
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'absent' }>

/** The session an execution advances a Run of, by the tenant's execution index. */
export async function sessionOfExecution(
  ports: ExecutionIndex,
  tenantText: string,
  execution: string,
): Promise<Outcome<SessionId, ExecutionSessionFailure>> {
  const found = await ports.tenantDomainLookup.lookup({ tenant: tenantText })
  if (found.kind !== 'ready')
    return fail({
      kind: 'unavailable',
      diagnostic:
        found.kind === 'unregistered' ? 'the tenant has no transaction domain' : found.diagnostic,
    })
  const indexed = await readSessionExecution(ports.storage, {
    domain: found.domain,
    handler:
      ports.sessionDomainLookup === undefined
        ? SESSION_EXECUTION_HANDLER
        : SESSION_EXECUTION_SESSION_HANDLER,
    protocol: SESSION_READ_PROTOCOL,
    tenant: tenantText,
    execution,
  })
  if (indexed.kind === 'unreadable')
    return fail({ kind: 'unavailable', diagnostic: 'the execution index is not readable' })
  if (indexed.kind === 'malformed')
    return fail({ kind: 'unavailable', diagnostic: 'the execution index row is malformed' })
  return indexed.row === null ? fail({ kind: 'absent' }) : succeed(indexed.row.session as SessionId)
}
