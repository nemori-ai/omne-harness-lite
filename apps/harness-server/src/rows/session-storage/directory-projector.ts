import { randomUUID } from 'node:crypto'
import type {
  SessionDirectoryFacts,
  SessionDirectoryOperation,
} from '@omne-harness/session-storage-sql'
import { SESSION_DIRECTORY } from '@omne-harness/session-storage-sql'
import { commitAnswer, type SqlStorage, type TenantDomainLookup } from '@omne-harness/sql-contract'

// The tenant's view follows the rounds of a session, not its commits: what the view already holds
// is not written, and a row that only moved what every commit moves waits for one that matters.

const MAX_OPS = 256
const GRACE_MS = 10
const RETRY_MS = 500
const ATTEMPTS = 2
const MAX_SESSIONS = 2048

const isListed = ({ kind }: SessionDirectoryOperation): boolean =>
  kind.startsWith('directory') || kind.startsWith('archive')

type DirectoryOp = Extract<SessionDirectoryOperation, { kind: 'directory' }>

function shownOf(op: DirectoryOp): string {
  const { last_activity_at: _at, version: _version, seq: _seq, ...shown } = op.row
  return JSON.stringify(shown)
}

function opKey(op: SessionDirectoryOperation): string {
  switch (op.kind) {
    case 'directory':
    case 'directory-remove':
      return 'directory'
    case 'archive':
    case 'archive-remove':
      return 'archive'
    case 'pending':
    case 'pending-remove':
      return `pending:${op.row.reason}`
    case 'scope':
    case 'scope-remove':
      return `scope:${op.row.scope}`
    case 'execution':
      return `execution:${op.row.execution}`
  }
}

type Slot = Readonly<{ tenant: string; session: string }> & {
  ops: Map<string, SessionDirectoryOperation>
  sending: Map<string, SessionDirectoryOperation>
  written: Map<string, SessionDirectoryOperation>
  due: boolean
  timer: ReturnType<typeof setTimeout> | undefined
  flight: Promise<void> | undefined
}

function hold(slot: Slot, op: SessionDirectoryOperation): void {
  const key = opKey(op)
  const latest = slot.sending.get(key) ?? slot.written.get(key)
  if (latest !== undefined && JSON.stringify(latest) === JSON.stringify(op)) {
    slot.ops.delete(key)
    return
  }
  slot.ops.set(key, op)
  const waits =
    op.kind === 'directory' && latest?.kind === 'directory' && shownOf(latest) === shownOf(op)
  if (!waits) slot.due = true
}

export type DirectoryProjectorOptions = Readonly<{
  storage: SqlStorage
  domains: TenantDomainLookup
  combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  warn: (message: string) => void
  /** Whether what the tenant's sessions committed so far is on disk: the view is written after it. */
  onDisk: (tenant: string) => Promise<boolean>
  /** A write of this session did not land: the view is behind until someone compares it again. */
  dropped?: (tenant: string, session: string) => void
  listed?: (tenant: string) => void
  retryMs?: number
}>

export type DirectoryProjector = Readonly<{
  project(facts: SessionDirectoryFacts): void
  /** Answers once everything this session has left so far is written, or dropped with a warning. */
  settled(tenant: string, session: string): Promise<void>
  shown(tenant: string): Promise<void>
  flushHeld(): Promise<void>
  close(): Promise<void>
}>

async function attempt(
  options: DirectoryProjectorOptions,
  tenant: string,
  ops: readonly SessionDirectoryOperation[],
): Promise<'landed' | 'dropped' | 'again'> {
  const found = await options.domains.lookup({ tenant })
  if (found.kind === 'unregistered') {
    options.warn(`session directory: tenant ${tenant} has no registered domain`)
    return 'dropped'
  }
  if (found.kind === 'unavailable') {
    options.warn(`session directory: ${found.diagnostic}`)
    return 'dropped'
  }
  if (!(await options.onDisk(tenant))) {
    options.warn('session directory: what the session committed is not on disk')
    return 'again'
  }
  const result = await options.storage.commit({
    identity: {
      scope: { kind: 'tenant', tenant },
      transactionDomain: found.domain.transactionDomain,
      operation: 'session.directory',
      protocolVersion: '2',
      operationKey: randomUUID(),
      recall: 'never',
    },
    combinationVersion: options.combination.combinationVersion,
    manifestDigest: options.combination.manifestDigest,
    commands: [{ participant: SESSION_DIRECTORY, facts: { kind: 'projection', ops } }],
  })
  const answer = commitAnswer(result)
  if (answer.kind === 'unknown') return 'again'
  if (answer.kind === 'settled' && answer.receipt.kind === 'committed') return 'landed'
  const why = answer.kind === 'settled' ? answer.receipt.kind : answer.said
  options.warn(`session directory: the projection commit did not land (${why})`)
  return 'dropped'
}

export function createDirectoryProjector(options: DirectoryProjectorOptions): DirectoryProjector {
  const slots = new Map<string, Slot>()
  let closed = false

  const retryMs = options.retryMs ?? RETRY_MS

  // Writes what the slot holds until it holds nothing: what arrives during a commit goes with the next.
  async function drain(slot: Slot): Promise<void> {
    while (slot.ops.size > 0) {
      const ops = [...slot.ops.values()].slice(0, MAX_OPS)
      for (const op of ops) {
        const key = opKey(op)
        slot.ops.delete(key)
        slot.sending.set(key, op)
      }
      slot.due = slot.ops.size > 0
      const landed = await commit(slot, ops)
      for (const op of ops) {
        const key = opKey(op)
        slot.sending.delete(key)
        if (!landed) slot.written.delete(key)
        else if (op.kind !== 'execution') slot.written.set(key, op)
      }
      if (!landed) options.dropped?.(slot.tenant, slot.session)
      else if (ops.some(isListed)) options.listed?.(slot.tenant)
    }
  }

  function flush(slot: Slot): Promise<void> {
    if (slot.timer !== undefined) clearTimeout(slot.timer)
    slot.timer = undefined
    slot.flight ??= drain(slot).finally(() => {
      slot.flight = undefined
      slot.due &&= slot.ops.size > 0
      if (slot.due) schedule(slot)
    })
    return slot.flight
  }

  async function commit(slot: Slot, ops: readonly SessionDirectoryOperation[]): Promise<boolean> {
    for (let tried = 1; tried <= ATTEMPTS; tried += 1) {
      try {
        const outcome = await attempt(options, slot.tenant, ops)
        if (outcome !== 'again') return outcome === 'landed'
      } catch (error) {
        options.warn(`session directory: ${String(error)}`)
      }
      await new Promise(resolve => setTimeout(resolve, retryMs))
      if (closed) return false
    }
    options.warn(`session directory: ${slot.session} projection dropped after ${ATTEMPTS} tries`)
    return false
  }

  function schedule(slot: Slot): void {
    if (slot.timer !== undefined || slot.flight !== undefined) return
    slot.timer = setTimeout(() => {
      void flush(slot)
    }, GRACE_MS)
    slot.timer.unref?.()
  }

  function slotOf(tenant: string, session: string): Slot {
    const key = `${tenant}\u0000${session}`
    let slot = slots.get(key)
    if (slot === undefined) {
      slot = {
        tenant,
        session,
        ops: new Map(),
        sending: new Map(),
        written: new Map(),
        due: false,
        timer: undefined,
        flight: undefined,
      }
      for (const [held, idle] of slots) {
        if (slots.size < MAX_SESSIONS) break
        if (idle.ops.size === 0 && idle.flight === undefined) slots.delete(held)
      }
    } else slots.delete(key)
    slots.set(key, slot)
    return slot
  }

  return {
    project(facts) {
      if (closed) return
      const touched = new Set<Slot>()
      for (const op of facts.ops) {
        const { tenant, session } = 'row' in op ? op.row : op
        const slot = slotOf(tenant, session)
        hold(slot, op)
        touched.add(slot)
      }
      for (const slot of touched) if (slot.due) schedule(slot)
    },
    async settled(tenant, session) {
      const slot = slots.get(`${tenant}\u0000${session}`)
      if (slot !== undefined) await flush(slot)
    },
    async shown(tenant) {
      const owing = [...slots.values()].filter(
        slot => slot.tenant === tenant && (slot.due || slot.flight !== undefined),
      )
      await Promise.all(owing.map(slot => slot.flight ?? flush(slot)))
    },
    async flushHeld() {
      await Promise.all([...slots.values()].filter(slot => slot.ops.size > 0).map(flush))
    },
    async close() {
      closed = true
      await Promise.all([...slots.values()].map(slot => flush(slot)))
    },
  }
}
