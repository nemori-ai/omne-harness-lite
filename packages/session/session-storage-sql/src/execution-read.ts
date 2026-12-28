import { randomUUID } from 'node:crypto'
import type { DurableEvidence } from '@omne-harness/session-contract'
import type { DomainRef, JsonValue, SqlStorage } from '@omne-harness/sql-contract'

export type SessionExecutionRead = Readonly<{ tenant: string; execution: string }>
export type SessionExecution = Readonly<{ session: string; run: string; position: string }>

export function decodeSessionExecution(output: JsonValue): SessionExecution | null | 'malformed' {
  if (output === null) return null
  if (typeof output !== 'object' || Array.isArray(output)) return 'malformed'
  const { session, run, position } = output as Readonly<Record<string, JsonValue>>
  return typeof session === 'string' && typeof run === 'string' && typeof position === 'string'
    ? { session, run, position }
    : 'malformed'
}

export type SessionExecutionRunEnd =
  | Readonly<{ kind: 'ended'; evidence: DurableEvidence }>
  | Readonly<{ kind: 'open' | 'unknown' }>

const isText = (value: JsonValue | undefined): value is string => typeof value === 'string'

export function decodeSessionExecutionRunEnd(output: JsonValue): SessionExecutionRunEnd | null {
  if (typeof output !== 'object' || output === null || Array.isArray(output)) return null
  const { kind, evidence } = output as Readonly<Record<string, JsonValue>>
  if (kind === 'open' || kind === 'unknown') return { kind }
  if (kind !== 'ended' || typeof evidence !== 'object' || evidence === null) return null
  const { owner, record, revision, digest } = evidence as Readonly<Record<string, JsonValue>>
  return isText(owner) && isText(record) && isText(revision) && isText(digest)
    ? { kind, evidence: { owner, record, revision, digest } }
    : null
}

export type SessionExecutionAnswer =
  | Readonly<{ kind: 'row'; row: SessionExecution | null }>
  | Readonly<{ kind: 'unreadable'; reason: string }>
  | Readonly<{ kind: 'malformed' }>

export const SESSION_EXECUTION_SESSION_HANDLER = 'session.execution-session'

const MAX_KNOWN = 4096
type Rows = WeakMap<object, Map<string, SessionExecution>>
const known: Rows = new WeakMap()
const committed: Rows = new WeakMap()

function keep(rows: Rows, database: object, key: string, row: SessionExecution): void {
  const held = rows.get(database) ?? new Map<string, SessionExecution>()
  rows.set(database, held)
  if (held.size >= MAX_KNOWN) held.delete(held.keys().next().value as string)
  held.set(key, row)
}

const committedKey = ({ tenant, execution }: SessionExecutionRead) =>
  JSON.stringify([tenant, execution])

/** An execution this process committed with its session: known here at once, though the tenant's view of it is written after. */
export function noteCommittedExecution(
  { database }: Pick<SqlStorage, 'database'>,
  { session, run, position, ...at }: SessionExecution & SessionExecutionRead,
): void {
  keep(committed, database, committedKey(at), { session, run, position })
}

/** The row of an execution in the index a handler reads. A row never changes once it is written, so one that was read is answered from memory for the same database: a service handle may differ from call to call. */
export async function readSessionExecution(
  storage: Pick<SqlStorage, 'read' | 'database'>,
  request: SessionExecutionRead &
    Readonly<{ domain: DomainRef; handler: string; protocol: string }>,
): Promise<SessionExecutionAnswer> {
  const { domain, handler, protocol, tenant, execution } = request
  const key = JSON.stringify([domain.transactionDomain, handler, tenant, execution])
  const held =
    known.get(storage.database)?.get(key) ??
    (handler === SESSION_EXECUTION_SESSION_HANDLER
      ? committed.get(storage.database)?.get(committedKey(request))
      : undefined)
  if (held !== undefined) return { kind: 'row', row: held }
  const result = await storage.read({
    domain,
    handler,
    protocol,
    requestKey: randomUUID(),
    input: { tenant, execution },
  })
  if (result.kind !== 'read')
    return {
      kind: 'unreadable',
      reason: result.kind === 'unavailable' ? result.reason : result.kind,
    }
  const row = decodeSessionExecution(result.output)
  if (row === 'malformed') return { kind: 'malformed' }
  if (row === null) return { kind: 'row', row }
  keep(known, storage.database, key, row)
  return { kind: 'row', row }
}
