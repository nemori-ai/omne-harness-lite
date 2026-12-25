import { randomUUID } from 'node:crypto'
import {
  SESSION_DIRECTORY,
  SessionDirectoryCurrentSchema,
  SessionDirectoryExpectedSchema,
  SessionExecutionRowSchema,
  type SessionDirectoryCurrent,
  type SessionDirectoryExpected,
  type SessionDirectoryOperation,
  type SessionExecutionRow,
} from '@omne-harness/session-storage-sql'
import type {
  DomainRef,
  JsonValue,
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'

// The tenant view may lag its sessions: comparing both sides writes again what a lost projection
// left behind. Every session is compared when the process starts; after that, one whose write dropped.

const PROTOCOL = '1'
const PAGE = 500
const MAX_OPS = 64
const ATTEMPTS = 2
const RETRY_MS = 500

type DirectoryRow = NonNullable<SessionDirectoryExpected['directory']>

function sameDirectory(left: DirectoryRow, right: DirectoryRow): boolean {
  return (
    left.tenant === right.tenant &&
    left.session === right.session &&
    left.created_at === right.created_at &&
    left.last_activity_at === right.last_activity_at &&
    left.lifecycle === right.lifecycle &&
    left.title === right.title &&
    left.version === right.version &&
    left.seq === right.seq &&
    left.relation_kind === right.relation_kind &&
    left.parent === right.parent &&
    left.origin === right.origin &&
    left.root === right.root &&
    left.depth === right.depth &&
    left.attendance === right.attendance &&
    left.definition === right.definition &&
    left.attached === right.attached &&
    left.pinned_at === right.pinned_at &&
    left.background_calls === right.background_calls
  )
}

const EXECUTION = 'execution'

async function unsettledOf(
  read: Read,
  domain: DomainRef,
  tenant: string,
  session: string,
): Promise<boolean | null> {
  const asked = { tenant, session, until: 'settled' }
  const output = await read(domain, 'execution-record.open-executions', asked).catch(() => null)
  const open = output as { kind?: unknown; executions?: unknown } | null
  return open?.kind === 'open' && Array.isArray(open.executions) ? open.executions.length > 0 : null
}

/** The operations that take the tenant view from what it holds now to what the session says. */
export function reconcileOps(
  expected: SessionDirectoryExpected,
  current: SessionDirectoryCurrent,
  executions: readonly SessionExecutionRow[],
  unsettled: boolean | null = null,
): readonly SessionDirectoryOperation[] {
  const { tenant, session } = expected.directory
  const ops: SessionDirectoryOperation[] = []
  if (current.directory === null || !sameDirectory(current.directory, expected.directory))
    ops.push({ kind: 'directory', row: expected.directory })
  if (expected.archive === null) {
    if (current.archive !== null) ops.push({ kind: 'archive-remove', tenant, session })
  } else if (
    current.archive === null ||
    current.archive.archived_at !== expected.archive.archived_at ||
    current.archive.archived_by !== expected.archive.archived_by
  )
    ops.push({ kind: 'archive', row: expected.archive })
  const held = new Set(current.pending)
  const marked = unsettled ?? held.has(EXECUTION)
  const pending = expected.pending.filter(reason => reason !== EXECUTION)
  if (marked) pending.push(EXECUTION)
  for (const reason of pending)
    if (!held.has(reason)) ops.push({ kind: 'pending', row: { tenant, reason, session } })
  const wanted = new Set(pending)
  for (const reason of current.pending)
    if (!wanted.has(reason)) ops.push({ kind: 'pending-remove', row: { tenant, reason, session } })
  const scoped = new Map(current.scopes.map(item => [item.scope, item.generation]))
  for (const { scope, generation } of expected.scopes)
    if (scoped.get(scope) !== generation)
      ops.push({ kind: 'scope', row: { tenant, scope, session, generation } })
  const kept = new Map(expected.scopes.map(item => [item.scope, item.generation]))
  for (const { scope, generation } of current.scopes)
    if (!kept.has(scope))
      ops.push({ kind: 'scope-remove', row: { tenant, scope, session, generation } })
  const indexed = new Set(current.executions.map(row => row.execution))
  for (const row of executions)
    if (!indexed.has(row.execution)) ops.push({ kind: 'execution', row })
  return ops
}

type Read = (domain: DomainRef, handler: string, input: JsonValue) => Promise<JsonValue>

const readOf =
  (storage: SqlStorage): Read =>
  async (domain, handler, input) => {
    const result = await storage.read({
      domain,
      handler,
      protocol: PROTOCOL,
      requestKey: randomUUID(),
      input,
    })
    return result.kind === 'read' ? result.output : null
  }

export const sessionUnsettled = (
  storage: SqlStorage,
  domain: DomainRef,
  tenant: string,
  session: string,
): Promise<boolean | null> => unsettledOf(readOf(storage), domain, tenant, session)

async function indexedExecutions(
  read: Read,
  domain: DomainRef,
  tenant: string,
  session: string,
): Promise<readonly SessionExecutionRow[] | null> {
  const rows: SessionExecutionRow[] = []
  let after: string | null = null
  for (;;) {
    const output = await read(domain, 'session.execution-index-scan', {
      tenant,
      session,
      after,
      limit: PAGE,
    })
    const listed = (output as { executions?: unknown } | null)?.executions
    if (!Array.isArray(listed)) return null
    for (const row of listed) {
      const parsed = SessionExecutionRowSchema.safeParse(row)
      if (!parsed.success) return null
      rows.push(parsed.data)
    }
    if (listed.length < PAGE) return rows
    after = rows.at(-1)?.execution ?? null
  }
}

export type DirectoryReconcilerOptions = Readonly<{
  storage: SqlStorage
  domains: TenantDomainLookup
  sessions: SessionDomainLookup
  tenants: () => Promise<readonly string[]>
  combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  warn: (message: string) => void
}>

export type DirectoryReconciler = Readonly<{
  sweep(): Promise<void>
  /** Brings the tenant view of one session to what the session says; false when a repair did not land. */
  session(tenant: string, session: string): Promise<boolean>
  close(): void
}>

/** A read of the tenant view that waits for this process's first sweep: what the last process committed and did not project is written again before the view is trusted. */
export function afterFirstSweep<I, T>(
  first: Promise<unknown>,
  read: (input: I) => Promise<T>,
): (input: I) => Promise<T> {
  const settled = first.then(
    () => undefined,
    () => undefined,
  )
  return async input => {
    await settled
    return read(input)
  }
}

export function createDirectoryReconciler(
  options: DirectoryReconcilerOptions,
): DirectoryReconciler {
  let closed = false
  let running = false

  const read = readOf(options.storage)

  async function expectedOf(
    tenant: string,
    session: string,
  ): Promise<SessionDirectoryExpected | null> {
    const found = await options.sessions.lookup({ tenant, session })
    if (found.kind !== 'ready') return null
    const output = await read(found.domain, 'session.directory-expected', { tenant, session })
    const parsed = SessionDirectoryExpectedSchema.safeParse(output)
    return parsed.success ? parsed.data : null
  }

  async function repair(
    tenant: string,
    domain: DomainRef,
    ops: readonly SessionDirectoryOperation[],
  ): Promise<boolean> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      try {
        const result = await options.storage.commit({
          identity: {
            scope: { kind: 'tenant', tenant },
            transactionDomain: domain.transactionDomain,
            operation: 'session.directory',
            protocolVersion: '2',
            operationKey: randomUUID(),
            recall: 'never',
          },
          combinationVersion: options.combination.combinationVersion,
          manifestDigest: options.combination.manifestDigest,
          commands: [{ participant: SESSION_DIRECTORY, facts: { kind: 'projection', ops } }],
        })
        if (result.kind === 'committed') return true
        if (result.kind !== 'unknown') {
          options.warn(`session directory reconcile: the repair did not land (${result.kind})`)
          return false
        }
      } catch (error) {
        options.warn(`session directory reconcile: ${String(error)}`)
      }
      await new Promise(resolve => setTimeout(resolve, RETRY_MS))
      if (closed) return false
    }
    options.warn('session directory reconcile: a repair was dropped after retries')
    return false
  }

  // A session that says nothing, or a view that cannot be read, is left for the next sweep.
  async function one(tenant: string, domain: DomainRef, session: string): Promise<boolean> {
    const expected = await expectedOf(tenant, session)
    if (expected === null) return true
    const output = await read(domain, 'session.directory-current', { tenant, session })
    const parsed = SessionDirectoryCurrentSchema.safeParse(output)
    if (!parsed.success) return true
    const found = await options.sessions.lookup({ tenant, session })
    const executions =
      found.kind === 'ready' ? await indexedExecutions(read, found.domain, tenant, session) : null
    if (executions === null) return true
    const unsettled =
      found.kind === 'ready' ? await unsettledOf(read, found.domain, tenant, session) : null
    const ops = reconcileOps(expected, parsed.data, executions, unsettled)
    for (let index = 0; index < ops.length; index += MAX_OPS)
      if (!(await repair(tenant, domain, ops.slice(index, index + MAX_OPS)))) return false
    return true
  }

  async function sweepTenant(tenant: string): Promise<void> {
    const tenantDomain = await options.domains.lookup({ tenant })
    if (tenantDomain.kind !== 'ready') {
      if (tenantDomain.kind === 'unavailable')
        options.warn(`session directory reconcile: ${tenantDomain.diagnostic}`)
      return
    }
    let after: string | null = null
    for (;;) {
      if (closed) return
      const page = await read(tenantDomain.domain, 'session.directory-scan', {
        tenant,
        after,
        limit: PAGE,
      })
      const sessions = (page as { sessions?: unknown } | null)?.sessions
      if (!Array.isArray(sessions) || sessions.length === 0) return
      for (const session of sessions) {
        if (closed) return
        if (typeof session !== 'string') continue
        if (!(await one(tenant, tenantDomain.domain, session))) return
      }
      if (sessions.length < PAGE) return
      after = sessions.at(-1) as string
    }
  }

  async function sweep(): Promise<void> {
    if (closed || running) return
    running = true
    try {
      for (const tenant of await options.tenants()) {
        if (closed) return
        try {
          await sweepTenant(tenant)
        } catch (error) {
          options.warn(`session directory reconcile: ${String(error)}`)
        }
      }
    } finally {
      running = false
    }
  }

  return {
    sweep,
    async session(tenant, session) {
      const found = await options.domains.lookup({ tenant })
      return found.kind === 'ready' ? one(tenant, found.domain, session) : false
    },
    close() {
      closed = true
    },
  }
}

export type Behind = Map<string, readonly [tenant: string, session: string]>

export async function viewCatchUp(
  projector: Readonly<{ flushHeld(): Promise<void> }>,
  reconciler: Pick<DirectoryReconciler, 'session'>,
  behind: Behind,
): Promise<void> {
  await projector.flushHeld()
  for (const [key, [tenant, session]] of Array.from(behind)) {
    behind.delete(key)
    const repaired = await reconciler.session(tenant, session).catch(() => false)
    if (!repaired && !behind.has(key)) behind.set(key, [tenant, session])
  }
}
