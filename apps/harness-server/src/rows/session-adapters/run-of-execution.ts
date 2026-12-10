import type { Failure } from '@omne-harness/agent-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { RunId, SessionFailure, SessionId, WorkSnapshot } from '@omne-harness/session-contract'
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

export type RunOfExecutionPorts = Readonly<{
  storage: SqlStorage | undefined
  tenantDomainLookup: TenantDomainLookup | undefined
  /** Given, the index is the tenant's projection: owner domains keep the record with the session. */
  sessionDomains: SessionDomainLookup | undefined
  readWork(session: SessionId): Promise<Outcome<WorkSnapshot, SessionFailure>> | undefined
}>

export type RunOfExecutionInput = Readonly<{
  tenant: TenantId
  execution: string
  action: string
  owner: string
}>

export type RunOfExecution = Readonly<{
  session: SessionId
  run: RunId
  snapshot: WorkSnapshot
}>

export type ExecutionIndexPorts = Pick<
  RunOfExecutionPorts,
  'storage' | 'tenantDomainLookup' | 'sessionDomains'
>

type IndexedExecution =
  | Readonly<{ kind: 'row'; row: Readonly<{ session: string; run: string }> | null }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** The row of an execution in the execution index of a tenant, the tenant given as text. */
async function indexedExecution(
  ports: ExecutionIndexPorts,
  tenant: string,
  execution: string,
): Promise<IndexedExecution> {
  const unavailable = (diagnostic: string): IndexedExecution => ({
    kind: 'unavailable',
    diagnostic,
  })
  const { storage, tenantDomainLookup } = ports
  if (tenantDomainLookup === undefined)
    return unavailable('the tenant domain lookup is not visible to this row')
  if (storage === undefined) return unavailable('the storage is not visible to this row')

  const domain = await tenantDomainLookup.lookup({ tenant })
  if (domain.kind === 'unregistered') return unavailable('the tenant has no transaction domain')
  if (domain.kind !== 'ready')
    return unavailable(`the tenant domain cannot be read (${domain.diagnostic})`)

  const read = await readSessionExecution(storage, {
    domain: domain.domain,
    handler:
      ports.sessionDomains === undefined
        ? SESSION_EXECUTION_HANDLER
        : SESSION_EXECUTION_SESSION_HANDLER,
    protocol: SESSION_READ_PROTOCOL,
    tenant,
    execution,
  })
  if (read.kind === 'unreadable')
    return unavailable(`the execution index is not readable (${read.reason})`)
  if (read.kind === 'malformed') return unavailable('the execution index row is malformed')
  return read
}

export async function sessionOfExecution(
  ports: ExecutionIndexPorts,
  tenant: string,
  execution: string,
): Promise<string | null | undefined> {
  const read = await indexedExecution(ports, tenant, execution)
  if (read.kind !== 'row') return undefined
  return read.row === null ? null : read.row.session
}

export async function runOfExecution(
  ports: RunOfExecutionPorts,
  input: RunOfExecutionInput,
): Promise<Outcome<RunOfExecution, Failure>> {
  const unavailable = (diagnostic: string): Outcome<never, Failure> =>
    fail({ kind: 'unavailable', owner: input.owner, diagnostic })

  const tenantText = tenantCodec.encode(input.tenant)
  if (!tenantText.ok) return fail({ kind: 'denied', action: input.action })
  const read = await indexedExecution(ports, tenantText.value, input.execution)
  if (read.kind === 'unavailable') return unavailable(read.diagnostic)
  const indexed = read.row
  if (indexed === null)
    return unavailable('the execution is not in the execution index of the tenant')
  const session = indexed.session as SessionId

  const reading = ports.readWork(session)
  if (reading === undefined) return unavailable('the session service is not available')
  const work = await reading
  if ('failure' in work) {
    const failure = work.failure
    if (failure.kind === 'denied') return fail({ kind: 'denied', action: failure.action })
    if (failure.kind === 'invalid')
      return fail({ kind: 'invalid', field: failure.field, reason: failure.reason })
    return unavailable(`the Session snapshot cannot be read (${failure.kind})`)
  }

  const run = work.ok.run
  if (run.kind === 'terminal' && run.terminal.run === indexed.run) return fail({ kind: 'terminal' })
  if (
    run.kind !== 'active' ||
    run.run !== indexed.run ||
    run.execution.execution !== input.execution
  )
    return fail({ kind: 'denied', action: input.action })
  return succeed({ session, run: run.run, snapshot: work.ok })
}
