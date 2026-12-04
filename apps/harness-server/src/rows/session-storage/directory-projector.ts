import { randomUUID } from 'node:crypto'
import type {
  SessionDirectoryFacts,
  SessionDirectoryOperation,
} from '@omne-harness/session-storage-sql'
import { SESSION_DIRECTORY } from '@omne-harness/session-storage-sql'
import type { SqlStorage, TenantDomainLookup } from '@omne-harness/sql-contract'

// What the session commits left for the tenant domain's view, written once per commit here and
// never inside a session commit. Operations that name the same row keep only the last one, so a
// burst of commits costs one projection commit per session.

const MAX_OPS = 256
const GRACE_MS = 10
const RETRY_MS = 500
const ATTEMPTS = 2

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
  timer: ReturnType<typeof setTimeout> | undefined
  running: boolean
}

export type DirectoryProjectorOptions = Readonly<{
  storage: SqlStorage
  domains: TenantDomainLookup
  combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  warn: (message: string) => void
}>

export type DirectoryProjector = Readonly<{
  project(facts: SessionDirectoryFacts): void
  close(): Promise<void>
}>

export function createDirectoryProjector(options: DirectoryProjectorOptions): DirectoryProjector {
  const slots = new Map<string, Slot>()
  let closed = false

  async function flush(slot: Slot): Promise<void> {
    slot.timer = undefined
    if (closed || slot.running) return
    const ops = [...slot.ops.values()].slice(0, MAX_OPS)
    if (ops.length === 0) return
    slot.running = true
    for (let index = 0; index < ops.length; index += MAX_OPS) slot.ops.delete(opKey(ops[index]!))
    const remaining = ops.slice(0, MAX_OPS)
    try {
      await commit(slot, remaining)
    } finally {
      slot.running = false
      if (slot.ops.size > 0 && !closed) schedule(slot)
      else if (slot.ops.size === 0) slots.delete(`${slot.tenant}\u0000${slot.session}`)
    }
  }

  async function commit(slot: Slot, ops: readonly SessionDirectoryOperation[]): Promise<void> {
    for (let attempt = 1; attempt <= ATTEMPTS; attempt += 1) {
      try {
        const found = await options.domains.lookup({ tenant: slot.tenant })
        if (found.kind === 'unregistered') {
          options.warn(`session directory: tenant ${slot.tenant} has no registered domain`)
          return
        }
        if (found.kind === 'unavailable') {
          options.warn(`session directory: ${found.diagnostic}`)
          return
        }
        const result = await options.storage.commit({
          identity: {
            scope: { kind: 'tenant', tenant: slot.tenant },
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
        if (result.kind === 'committed') return
        if (result.kind !== 'unknown') {
          options.warn(`session directory: the projection commit did not land (${result.kind})`)
          return
        }
      } catch (error) {
        options.warn(`session directory: ${String(error)}`)
      }
      await new Promise(resolve => setTimeout(resolve, RETRY_MS))
      if (closed) return
    }
    options.warn(`session directory: ${slot.session} projection dropped after ${ATTEMPTS} tries`)
  }

  function schedule(slot: Slot): void {
    if (slot.timer !== undefined || slot.running) return
    slot.timer = setTimeout(() => {
      void flush(slot)
    }, GRACE_MS)
    slot.timer.unref?.()
  }

  return {
    project(facts) {
      if (closed) return
      for (const op of facts.ops) {
        const { tenant, session } = 'row' in op ? op.row : op
        const key = `${tenant}\u0000${session}`
        let slot = slots.get(key)
        if (slot === undefined) {
          slot = { tenant, session, ops: new Map(), timer: undefined, running: false }
          slots.set(key, slot)
        }
        slot.ops.set(opKey(op), op)
      }
      for (const slot of slots.values()) schedule(slot)
    },
    async close() {
      closed = true
      const pending = [...slots.values()]
      for (const slot of pending) if (slot.timer !== undefined) clearTimeout(slot.timer)
      await Promise.all(pending.map(slot => flush(slot)))
    },
  }
}
