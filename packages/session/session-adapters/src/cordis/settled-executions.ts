import { randomUUID } from 'node:crypto'
import type {
  AgentExecutionId,
  AgentJournal,
  DurableEvidence,
  ExecutionRevision,
  Failure,
} from '@omne-harness/agent-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import {
  EXECUTION_RECORD_HANDLERS,
  SESSION_READ_PROTOCOL,
  decodeExecutionRecordRetired,
  decodeExecutionSweepReply,
  executionRecordSweepFacts,
} from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, SessionDomainLookup, SqlStorage } from '@omne-harness/sql-contract'
import { commitJournal, type GenerationMemory, type JournalCombination } from '../journal-commit.ts'
import { emptySessionView, type SessionJournalView } from '../journal/index.ts'
import { EXEC_FAMILY } from '../journal/items.ts'
import { SharedMap } from '../journal/shared-map.ts'
import { fetchNamed } from './block-read.ts'
import { HeldBlocks } from './held-blocks.ts'
import { turn, type Turns } from './event-stream.ts'
import { readOpenItems, recordsView, type FullViews } from './item-read.ts'
import { unavailable } from './journal-publication.ts'
import { readerOf, type OperationRead, type Reader } from './journal-read.ts'

export type TenantSweepOptions = Readonly<{
  storage: SqlStorage
  combination: JournalCombination
  generations: GenerationMemory
  writerGeneration?: string
  // With a session-domain lookup, one domain holds one session: the sweep follows each session.
  // Without it, one domain holds the whole tenant: the sweep reads the tenant once.
  sessionDomainLookup?: SessionDomainLookup | undefined
  published?:
    | ((tenant: TenantId, session: SessionId, execution: AgentExecutionId) => void)
    | undefined
}>

export type TenantSweep = Readonly<{
  // The writer generation: a settling commit records it, and the sweep keeps what it settled.
  generation: string
  open: (tenant: TenantId, tenantText: string, session: string, domain: DomainRef) => Promise<void>
  // The door of a tenant at boot. One domain a tenant: swept before the door answers. One domain a
  // session: every session the tenant lists is swept behind the door, so none waits for a request.
  openTenant: (tenant: TenantId, tenantText: string, domain: DomainRef) => Promise<void>
}>

const SWEEP_PAGE = 500
const keyOf = (tenantText: string, session: string): string => JSON.stringify([tenantText, session])

export function createTenantSweep(options: TenantSweepOptions): TenantSweep {
  const generation = options.writerGeneration ?? randomUUID()
  const opened = new Map<string, Promise<void>>()

  async function sweep(tenant: TenantId, tenantText: string, domain: DomainRef): Promise<boolean> {
    const output = await readerOf(options.storage, domain)(EXECUTION_RECORD_HANDLERS.retired, {
      tenant: tenantText,
      generation,
    })
    const retired = output.kind === 'read' ? decodeExecutionRecordRetired(output.output) : null
    if (retired === null) return false
    for (const { session, execution } of retired.waiting)
      try {
        options.published?.(tenant, session as SessionId, execution as AgentExecutionId)
      } catch {}
    if (!retired.settled) return true
    const outcome = await commitJournal({
      storage: options.storage,
      domain,
      combination: options.combination,
      operation: `sweep_${randomUUID()}`,
      recall: 'never',
      commands: [executionRecordSweepFacts(tenant, generation)],
      generations: options.generations,
    })
    if (outcome.kind !== 'committed') return false
    const entry = outcome.receipt.responses.find(item => item.participant === 'execution-record')
    return entry !== undefined && decodeExecutionSweepReply(entry.reply).kind === 'swept'
  }

  const open: TenantSweep['open'] = async (tenant, tenantText, session, domain) => {
    const key = options.sessionDomainLookup === undefined ? tenantText : keyOf(tenantText, session)
    let held = opened.get(key)
    if (held === undefined) {
      held = sweep(tenant, tenantText, domain).then(done => {
        if (!done) opened.delete(key)
      })
      opened.set(key, held)
    }
    await held
  }

  const listed = new Set<string>()
  async function everySession(
    tenant: TenantId,
    tenantText: string,
    domain: DomainRef,
    lookup: SessionDomainLookup,
  ): Promise<void> {
    for (let after: string | null = null; ;) {
      const page = await options.storage.read({
        domain,
        handler: 'session.directory-scan',
        protocol: SESSION_READ_PROTOCOL,
        requestKey: randomUUID(),
        input: { tenant: tenantText, after, limit: SWEEP_PAGE },
      })
      const sessions =
        page.kind === 'read' ? (page.output as { sessions?: unknown }).sessions : null
      if (!Array.isArray(sessions) || sessions.length === 0) return
      for (const session of sessions as string[]) {
        const found = await lookup.lookup({ tenant: tenantText, session })
        if (found.kind === 'ready') await open(tenant, tenantText, session, found.domain)
      }
      if (sessions.length < SWEEP_PAGE) return
      after = sessions.at(-1) as string
    }
  }

  return {
    generation,
    open,
    openTenant: async (tenant, tenantText, domain) => {
      const lookup = options.sessionDomainLookup
      if (lookup === undefined) return open(tenant, tenantText, '', domain)
      if (listed.has(tenantText)) return
      listed.add(tenantText)
      void everySession(tenant, tenantText, domain, lookup).catch(() => {
        listed.delete(tenantText)
      })
    },
  }
}

export type SettledBook = {
  view: SessionJournalView
  readonly full: Readonly<{ delete(key: string): unknown }>
  readonly loaded: Set<string>
  readonly settled: Set<string>
  readonly origins: Readonly<{ keys(): Iterable<string>; delete(key: string): unknown }>
  readonly refs: Readonly<{ settled(execution: string): void }>
  readonly kept: Readonly<{ settled(execution: string): void }>
}

export function forget(book: SettledBook, execution: string): void {
  book.full.delete(execution)
  book.loaded.delete(execution)
  book.settled.add(execution)
  book.refs.settled(execution)
  book.kept.settled(execution)
  for (const key of book.origins.keys())
    if (key.startsWith(`${execution}\0`)) book.origins.delete(key)
}

type RestingBook = {
  copy: unknown
  view: SessionJournalView
  published: number | null
  blobs: HeldBlocks
  readonly parsed: Map<string, unknown>
  readonly loaded: Set<string>
  readonly settled: Set<string>
  readonly full: Readonly<{ clear(): void }>
  readonly kept: Readonly<{ clear(): void }>
}

export function rested(book: RestingBook): void {
  book.copy = null
  book.view = emptySessionView()
  book.published = null
  // A new one: what was worked out from these blocks is remembered by the map that held them.
  book.blobs = new HeldBlocks()
  book.parsed.clear()
  book.loaded.clear()
  book.settled.clear()
  book.full.clear()
  book.kept.clear()
}

export function evict(book: SettledBook, execution: AgentExecutionId): void {
  const executions = new SharedMap(book.view.executions)
  executions.delete(execution)
  book.view = { ...book.view, executions }
  forget(book, execution)
}

export type BlockBook = SettledBook &
  Readonly<{
    tenantText: string
    session: string
    blobs: HeldBlocks
    full: FullViews
    turns: Turns
  }>

export async function fetchBlobs(
  book: BlockBook,
  read: Reader,
  served: string | null,
): Promise<Failure | null> {
  for (const view of recordsView(book.view, book.full).executions.values()) {
    const missing = await fetchNamed(read, book.tenantText, view, book.blobs)
    if (missing === null) continue
    const scope = { tenant: book.tenantText, session: book.session, execution: view.execution }
    if ((await readOpenItems(read, scope, [EXEC_FAMILY])).kind !== 'settled')
      return unavailable(`the content block ${missing} of the Agent records is not readable`)
    evict(book, view.execution)
    turn(book.turns)
    if (view.execution === served) return { kind: 'terminal' }
  }
  return null
}

type Query<P> = AgentJournal<P>['query']

export function reclaimedCommit<P>(
  input: Parameters<Query<P>>[0],
  found: Extract<OperationRead, { kind: 'reclaimed' }>,
): Awaited<ReturnType<Query<P>>> | null {
  if (found.published !== found.tombstone.settled) return null
  return succeed({
    kind: 'committed',
    receipt: {
      operation: input.operation,
      execution: input.execution,
      revision: found.tombstone.revision as ExecutionRevision,
      evidence: found.tombstone.receipt as unknown as DurableEvidence,
      state: 'applied',
    },
  })
}
