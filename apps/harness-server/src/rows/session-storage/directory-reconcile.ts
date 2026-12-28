import { randomUUID } from 'node:crypto'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  DRB_UNKNOWN,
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
  ReadOptions,
  SessionDomainLookup,
  SqlStorage,
  TenantDomainLookup,
} from '@omne-harness/sql-contract'

// The tenant view may lag its sessions: comparing both sides writes again what a lost projection
// left behind. When the process starts, first the sessions its last life left are compared, tenant by tenant
// as each is asked for, then every one no other process answers for; after that, one whose write dropped.

const PROTOCOL = '1'
const PAGE = 500
const MAX_OPS = 64
const ATTEMPTS = 2
const RETRY_MS = 500
const RECOVERED_AT_ONCE = 8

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
    left.selected_drb === right.selected_drb &&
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

type Read = (
  domain: DomainRef,
  handler: string,
  input: JsonValue,
  options?: Pick<ReadOptions, 'opensAtRest'>,
) => Promise<JsonValue>

const readOf =
  (storage: SqlStorage): Read =>
  async (domain, handler, input, options) => {
    const requestKey = randomUUID()
    const result = await storage.read(
      { domain, handler, protocol: PROTOCOL, requestKey, input },
      options,
    )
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
  leave: (domain: DomainRef) => Promise<unknown>
  /** Whether another process that is up holds this session: it writes the session's place in the view itself. */
  heldElsewhere: (domain: DomainRef) => Promise<boolean>
  /** Whether the last life of this process ended with this session in its hands: what it had not projected is lost with it. */
  leftHere: (domain: DomainRef) => Promise<boolean>
  combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  warn: (message: string) => void
}>

export type DirectoryReconciler = Readonly<{
  /** Compares the view with every session no other process answers for, tenant by tenant. */
  sweep(): Promise<void>
  /** Answers once the sessions of this tenant that the last life of this process left are in the view as they say. */
  recovered(tenant: string): Promise<void>
  /** Brings the tenant view of one session to what the session says; false when a repair did not land. */
  session(tenant: string, session: string): Promise<boolean>
  close(): void
}>

/** A read of the tenant view that waits for what the last life of this process left of that tenant: what it committed and did not project is written again before the view is trusted. */
export function afterRecovery<I extends Readonly<{ tenant: TenantId }>, T>(
  recovered: (tenant: string) => Promise<unknown>,
  read: (input: I) => Promise<T>,
): (input: I) => Promise<T> {
  return async input => {
    const tenant = tenantCodec.encode(input.tenant)
    if (tenant.ok) await recovered(tenant.value).catch(() => undefined)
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
    { domain, tenant, session }: Readonly<{ domain: DomainRef; tenant: string; session: string }>,
    opensAtRest: boolean,
  ): Promise<SessionDirectoryExpected | null> {
    const asked = { tenant, session }
    const output = await read(domain, 'session.directory-expected', asked, { opensAtRest })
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

  // A session that says nothing, or a view that cannot be read, is left for the next sweep. One whose row lacks what it selects was written by an earlier version: it is opened once for that, and let go again before the next.
  async function one(
    tenant: string,
    view: DomainRef,
    session: string,
    recovers = false,
  ): Promise<boolean> {
    const output = await read(view, 'session.directory-current', { tenant, session })
    const parsed = SessionDirectoryCurrentSchema.safeParse(output)
    if (!parsed.success) return true
    const found = await options.sessions.lookup({ tenant, session })
    if (found.kind !== 'ready') return true
    const { domain } = found
    const isLacking = parsed.data.directory?.selected_drb === DRB_UNKNOWN
    if (!isLacking && !recovers && (await options.heldElsewhere(domain))) return true
    try {
      const expected = await expectedOf({ domain, tenant, session }, isLacking || recovers)
      if (expected === null) return true
      const executions = await indexedExecutions(read, domain, tenant, session)
      if (executions === null) return true
      const unsettled = await unsettledOf(read, domain, tenant, session)
      const ops = reconcileOps(expected, parsed.data, executions, unsettled)
      for (let index = 0; index < ops.length; index += MAX_OPS)
        if (!(await repair(tenant, view, ops.slice(index, index + MAX_OPS)))) return false
      return true
    } finally {
      if (isLacking) await options.leave(domain).catch(() => undefined)
    }
  }

  /** The sessions of the tenant's view, page by page, until `each` says to stop. */
  async function walk(
    tenant: string,
    each: (view: DomainRef, session: string) => Promise<boolean>,
  ): Promise<void> {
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
        if (!(await each(tenantDomain.domain, session))) return
      }
      if (sessions.length < PAGE) return
      after = sessions.at(-1) as string
    }
  }

  const sweepTenant = (tenant: string): Promise<void> =>
    walk(tenant, (view, session) => one(tenant, view, session))

  /** Each session left is opened to be read, a few at once: a read of the tenant waits for all of them. */
  async function recover(tenant: string): Promise<void> {
    const due: Readonly<{ view: DomainRef; session: string }>[] = []
    await walk(tenant, async (view, session) => {
      const found = await options.sessions.lookup({ tenant, session })
      if (found.kind === 'ready' && (await options.leftHere(found.domain)))
        due.push({ view, session })
      return true
    })
    const line = due.values()
    const work = async (): Promise<void> => {
      for (const { view, session } of line) if (!closed) await one(tenant, view, session, true)
    }
    await Promise.all(Array.from({ length: RECOVERED_AT_ONCE }, work))
  }

  const recovering = new Map<string, Promise<void>>()
  const recovered = (tenant: string): Promise<void> => {
    const running = recovering.get(tenant) ?? recover(tenant)
    recovering.set(tenant, running)
    return running
  }

  async function sweep(): Promise<void> {
    if (closed || running) return
    running = true
    try {
      for (const tenant of await options.tenants()) {
        if (closed) return
        try {
          await recovered(tenant)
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
    recovered,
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
