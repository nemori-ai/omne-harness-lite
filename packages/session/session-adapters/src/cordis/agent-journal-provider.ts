import {
  SessionModelHistoryReadiness,
  sessionModelHistoryReadinessKey,
} from './model-history-readiness.ts'
import { randomUUID } from 'node:crypto'
import { SessionExecutionStatus, type ReadExecutionStatus } from './execution-status.ts'
import type { Context } from '@deepseek-ai/cordis'
import type {
  AgentExecutionId,
  AgentJournal,
  AgentJournalEntries,
  AgentLoopJournal,
  LoopGraphs,
  AgentMaterials,
  AgentReceivedCommits,
  AgentReceivedRecords,
  CompactionInputStore,
  DurableEvidence,
  Failure,
  ModelReceptionTargets,
  ReceptionSettled,
  ToolReceptionTargets,
} from '@omne-harness/agent-contract'
import {
  AgentJournalEntriesService,
  LoopJournalService,
  LoopGraphsService,
  AgentJournalService,
  AgentMaterialsService,
  AgentReceivedCommitsService,
  AgentReceivedRecordsService,
  CompactionInputStoreService,
  ModelReceptionTargetsService,
  ToolReceptionTargetsService,
} from '@omne-harness/agent-cordis-contract/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { SessionId } from '@omne-harness/session-contract'
import type {
  SessionAdoptedRequests,
  SessionRequestContents,
  SessionExecutionLog,
  SessionExecutionLogOpened,
} from '@omne-harness/session-cordis-contract'
import {
  SessionAdoptedRequestsService,
  SessionRequestContentsService,
  SessionExecutionLogService,
  sessionAccessCheckKey,
  sessionDerivedInputsKey,
  sessionKey,
} from '@omne-harness/session-cordis-contract/cordis'
import {
  EXECUTION_RECORD_HANDLERS,
  SESSION_EXECUTION_HANDLER,
  SESSION_EXECUTION_RUN_END_HANDLER,
  SESSION_EXECUTION_SESSION_HANDLER,
  SESSION_READ_PROTOCOL,
  decodeExecutionRecordEvents,
  decodeSessionExecution,
  decodeSessionExecutionRunEnd,
} from '@omne-harness/session-storage-sql/participants'
import type { DomainRef, SessionDomainLookup } from '@omne-harness/sql-contract'
import {
  sessionDomainLookupKey,
  storageKey,
  tenantDomainLookupKey,
} from '@omne-harness/sql-contract/cordis'
import {
  createSessionLogJournal,
  materialSessionOf,
  type SessionLogJournalOptions,
  type SessionLogJournalProvider,
} from './agent-journal.ts'
import { adoptedRequestsOf } from './adopted-requests.ts'
import { EXEC_FAMILY } from '../journal/items.ts'
import { readOpenItems } from './item-read.ts'
import { readerOf, readOpenExecutions } from './journal-read.ts'
import { resolveSessionDomain, type JournalStateSource } from './journal-state.ts'
import { readKeptValue, type KeptBlobsOptions } from './kept-blobs.ts'
import { SessionKeptValues } from './kept-values.ts'
import { sessionLoopGraphs } from './loop-graphs.ts'
import { announcePublished } from './published-queue.ts'
import { createSqlCompactionInputs } from './compaction-inputs-sql.ts'
import { createRequestContents, sessionPlacesOf } from './request-contents.ts'
import { readGuidanceHistory } from './guidance-history.ts'
import { handoffsLiftedIn } from './handoff-standing.ts'
import { createModelReminders } from './model-reminders.ts'
import { forwardedWrites } from './journal-writes.ts'
import type { StepDirectory } from './working-directory-step.ts'
import type { DescriptorCatalog } from '@omne-harness/runtime-context-contract'
import {
  runtimeContextKey,
  runtimeContextReaderEligibilityKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'

const OWNER = 'session-log-journal'
const LOGGER = 'session-adapters/agent-journal'
const ROUTE_CACHE_ENTRIES = 4096

export type ExecutionRoutedJournalOptions<P> = SessionLogJournalOptions<P> &
  Readonly<{ routeCacheEntries?: number }>

type Journal<P> = AgentJournal<P>
const CAPABILITIES: Journal<unknown>['capabilities'] = {
  coordination: 'coordinated',
  participants: new Set(['message', 'context-transition', 'custody', 'processed']),
}

type Materials<P> = AgentMaterials<P, ContentBlock>
type SessionView<P> = SessionLogJournalProvider<P>
type Scope = Readonly<{ tenant: TenantId; execution: AgentExecutionId }>
type Route<P> = Readonly<{ session: SessionId; view: SessionView<P> }>

const unavailable = (diagnostic: string): Failure => ({
  kind: 'unavailable',
  owner: OWNER,
  diagnostic,
})

const isSettled = (value: unknown): value is ReceptionSettled =>
  typeof value === 'object' && value !== null && 'kind' in value

async function indexedSession(
  options: JournalStateSource,
  tenant: string,
  execution: Scope['execution'],
  action: string,
): Promise<Outcome<SessionId, Failure>> {
  let found
  try {
    found = await options.tenantDomainLookup.lookup({ tenant })
  } catch (error) {
    return fail(unavailable(`tenant domain lookup threw: ${String(error)}`))
  }
  if (found.kind !== 'ready')
    return fail(
      unavailable(
        found.kind === 'unregistered' ? 'the tenant has no transaction domain' : found.diagnostic,
      ),
    )
  // Apart owner domains keep the session-side index out of the tenant domain: the map read here
  // is the tenant's copy. One domain for everything keeps the index where the commits write it.
  const handler =
    options.sessionDomainLookup === undefined
      ? SESSION_EXECUTION_HANDLER
      : SESSION_EXECUTION_SESSION_HANDLER
  let result
  try {
    result = await options.storage.read({
      domain: found.domain,
      handler,
      protocol: SESSION_READ_PROTOCOL,
      requestKey: randomUUID(),
      input: { tenant, execution },
    })
  } catch (error) {
    return fail(unavailable(`the execution index read threw: ${String(error)}`))
  }
  if (result.kind !== 'read') return fail(unavailable('the execution index is not readable'))
  const indexed = decodeSessionExecution(result.output)
  if (indexed === 'malformed') return fail(unavailable('the execution index row is malformed'))
  if (indexed === null) return fail({ kind: 'denied', action })
  return succeed(indexed.session as SessionId)
}

async function settledAt<P>(
  options: ExecutionRoutedJournalOptions<P>,
  scope: Scope,
  session: SessionId,
): Promise<ReceptionSettled | null> {
  const tenant = tenantCodec.encode(scope.tenant)
  if (!tenant.ok) return null
  // The execution's items and events are the session's own facts.
  const domain = await resolveSessionDomain(options, tenant.value, session)
  if (domain.kind !== 'ready') return null
  const read = readerOf(options.storage, domain.domain)
  const at = { tenant: tenant.value, session, execution: scope.execution }
  const items = await readOpenItems(read, at, [EXEC_FAMILY])
  const output = await read(EXECUTION_RECORD_HANDLERS.events, { ...at, after: '0' })
  const head = output.kind === 'read' ? decodeExecutionRecordEvents(output.output) : null
  if (items.kind === 'settled')
    return head?.kind === 'events' && head.receipt !== null
      ? { kind: 'settled', evidence: head.receipt as unknown as DurableEvidence }
      : null
  if (items.kind !== 'read' || head?.kind !== 'denied') return null
  const end = await read(SESSION_EXECUTION_RUN_END_HANDLER, at)
  const ended = end.kind === 'read' ? decodeSessionExecutionRunEnd(end.output) : null
  return ended?.kind === 'ended' ? { kind: 'settled', evidence: ended.evidence } : null
}

type ResolveTarget<P, T> = (view: SessionView<P>) => Promise<Outcome<T | ReceptionSettled, Failure>>

async function resolvedOn<P, T extends Readonly<{ execution: AgentExecutionId }> | null>(
  options: ExecutionRoutedJournalOptions<P>,
  found: Outcome<Route<P>, Failure>,
  scope: Scope,
  call: ResolveTarget<P, T>,
): Promise<Outcome<T | ReceptionSettled, Failure>> {
  if ('failure' in found) return fail<Failure>(found.failure)
  const answered = await call(found.ok.view)
  if ('failure' in answered) {
    const settled = await settledAt(options, scope, found.ok.session)
    return settled === null ? answered : succeed(settled)
  }
  const target = answered.ok
  return isSettled(target) || target === null || target.execution === scope.execution
    ? answered
    : fail<Failure>({ kind: 'denied', action: 'resolve' })
}

function rememberRoute<P>(
  routes: Map<string, Route<P>>,
  limit: number,
  key: string,
  route: Route<P>,
): void {
  routes.delete(key)
  routes.set(key, route)
  while (routes.size > limit) {
    const oldest = routes.keys().next().value
    if (oldest === undefined) break
    routes.delete(oldest)
  }
}

// A material names the session that keeps it: the read goes there, within the tenant that asks.
function sourced<P, A>(
  journals: ReturnType<typeof createSessionLogJournal<P>>,
  action: string,
  input: Parameters<Materials<P>['read']>[0],
  call: (materials: Materials<P>) => Promise<Outcome<A, Failure>>,
): Promise<Outcome<A, Failure>> {
  const tenant = tenantCodec.encode(input.tenant)
  if (!tenant.ok) return Promise.resolve(fail({ kind: 'denied', action }))
  const named = materialSessionOf(input.source)
  if (named === null || named.tenant !== tenant.value)
    return Promise.resolve(fail(unavailable('the material source names no session of this tenant')))
  return call(journals.forSession({ tenant: input.tenant, session: named.session }).materials)
}

/** Where the rows kept for a session are read: its own domain when sessions keep theirs apart, found by the session or by its execution. */
export function keptIn(options: JournalStateSource, unplaced: string): KeptBlobsOptions {
  const { storage, tenantDomainLookup } = options
  if (options.sessionDomainLookup === undefined) return { storage, tenantDomainLookup }
  return {
    storage,
    tenantDomainLookup,
    keptDomain: async (tenant, { session, execution }) => {
      if (session !== undefined) return resolveSessionDomain(options, tenant, session)
      if (execution === undefined) return { kind: 'unavailable', diagnostic: unplaced }
      const of = execution as Scope['execution']
      const indexed = await indexedSession(options, tenant, of, 'read-loop-graph')
      if ('ok' in indexed) return resolveSessionDomain(options, tenant, indexed.ok)
      const diagnostic = `the session of execution ${execution} is not known`
      return { kind: 'unavailable', diagnostic }
    },
  }
}

export function executionLoopGraphs(options: JournalStateSource): LoopGraphs<unknown> {
  return sessionLoopGraphs(keptIn(options, 'the graph is asked for without its execution'))
}

type Routing<P> = (scope: Scope, action: string) => Promise<Outcome<Route<P>, Failure>>

function receptionTargetsOf<P>(
  options: ExecutionRoutedJournalOptions<P>,
  routeOf: Routing<P>,
): Readonly<{ targets: ModelReceptionTargets<P>; toolTargets: ToolReceptionTargets<P> }> {
  async function targetsAt<A>(
    action: string,
    scope: Scope,
    call: (view: SessionView<P>) => Promise<Outcome<A, Failure>>,
  ): Promise<Outcome<A, Failure>> {
    const found = await routeOf(scope, action)
    if ('failure' in found) return fail<Failure>(found.failure)
    const answered = await call(found.ok.view)
    if ('ok' in answered || answered.failure.kind !== 'denied') return answered
    const settled = await settledAt(options, scope, found.ok.session)
    return settled === null ? answered : fail<Failure>({ kind: 'terminal' })
  }

  const resolvedAt = async <T extends Readonly<{ execution: AgentExecutionId }> | null>(
    action: string,
    scope: Scope,
    call: ResolveTarget<P, T>,
  ) => resolvedOn(options, await routeOf(scope, action), scope, call)

  const targets: ModelReceptionTargets<P> = {
    forExecution: input =>
      targetsAt(
        'targets.forExecution',
        { tenant: input.access.tenant, execution: input.execution },
        view => view.targets.forExecution(input),
      ),
    async resolve(input) {
      const { execution } = input
      if (execution === undefined) return fail<Failure>({ kind: 'denied', action: 'resolve' })
      return resolvedAt('resolve', { tenant: input.access.tenant, execution }, view =>
        view.targets.resolve(input),
      )
    },
  }

  const toolTargets: ToolReceptionTargets<P> = {
    forExecution: input =>
      targetsAt(
        'toolTargets.forExecution',
        { tenant: input.access.tenant, execution: input.execution },
        view => view.toolTargets.forExecution(input),
      ),
    async resolve(input) {
      const { execution } = input
      if (execution === undefined) return fail<Failure>({ kind: 'denied', action: 'resolve' })
      return resolvedAt('toolTargets.resolve', { tenant: input.access.tenant, execution }, view =>
        view.toolTargets.resolve(input),
      )
    },
  }
  return { targets, toolTargets }
}

const bySessionOf = <P>({
  openTenant,
  ensureModelHistory,
  letGo,
}: ReturnType<typeof createSessionLogJournal<P>>) => ({ openTenant, ensureModelHistory, letGo })

export function createExecutionRoutedJournal<P>(options: ExecutionRoutedJournalOptions<P>) {
  const journals = createSessionLogJournal<P>(options)
  const limit = options.routeCacheEntries ?? ROUTE_CACHE_ENTRIES
  const routes = new Map<string, Route<P>>()
  let closed = false

  async function routeOf(scope: Scope, action: string): Promise<Outcome<Route<P>, Failure>> {
    if (closed) return fail(unavailable('the agentJournal plugin has stopped'))
    const tenant = tenantCodec.encode(scope.tenant)
    if (!tenant.ok) return fail({ kind: 'denied', action })
    const key = JSON.stringify([tenant.value, scope.execution])
    const cached = routes.get(key)
    if (cached !== undefined) return succeed(cached)
    const indexed = await indexedSession(options, tenant.value, scope.execution, action)
    if ('failure' in indexed) return indexed
    const session = indexed.ok
    const route = { session, view: journals.forSession({ tenant: scope.tenant, session }) }
    rememberRoute(routes, limit, key, route)
    return succeed(route)
  }

  async function viewOf(scope: Scope, action: string): Promise<Outcome<SessionView<P>, Failure>> {
    const found = await routeOf(scope, action)
    return 'failure' in found ? fail<Failure>(found.failure) : succeed(found.ok.view)
  }

  function announce(scope: Scope, session: SessionId): void {
    if (closed || options.published === undefined) return
    try {
      options.published(scope.tenant, session, scope.execution)
    } catch {}
  }

  function routedView<A>(
    action: string,
    scope: Scope,
    call: (view: SessionView<P>) => Promise<Outcome<A, Failure>>,
  ): Promise<Outcome<A, Failure>> {
    return viewOf(scope, action).then(found =>
      'failure' in found ? fail<Failure>(found.failure) : call(found.ok),
    )
  }

  async function routedWrite<A>(
    action: string,
    scope: Scope,
    call: (view: SessionView<P>) => Promise<Outcome<A, Failure>>,
  ): Promise<Outcome<A, Failure>> {
    const found = await routeOf(scope, action)
    if ('failure' in found) return fail<Failure>(found.failure)
    const answered = await call(found.ok.view)
    if ('ok' in answered) announce(scope, found.ok.session)
    return answered
  }

  function routed<A>(
    action: string,
    scope: Scope,
    call: (journal: Journal<P>) => Promise<Outcome<A, Failure>>,
  ): Promise<Outcome<A, Failure>> {
    return routedView(action, scope, view => call(view.journal))
  }

  function written<A>(
    action: string,
    scope: Scope,
    call: (journal: Journal<P>) => Promise<Outcome<A, Failure>>,
  ): Promise<Outcome<A, Failure>> {
    return routedWrite(action, scope, view => call(view.journal))
  }

  const journal: Journal<P> = {
    capabilities: CAPABILITIES,
    ...forwardedWrites<P>(written),
    inputs: input => routed('inputs', input, j => j.inputs(input)),
    reach: input => routed('reach', input, j => j.reach(input)),
    query: input => routed('query', input, j => j.query(input)),
    inputAcceptance: input => routed('inputAcceptance', input, j => j.inputAcceptance(input)),
    output: {
      read: input => routed('read', input, j => j.output.read(input)),
      async *events(input) {
        const found = await viewOf(input, 'events')
        if ('failure' in found) {
          yield fail<Failure>(found.failure)
          return
        }
        yield* found.ok.journal.output.events(input)
      },
    },
  }

  const loopJournal: AgentLoopJournal<P> = {
    openLoop: input => routedWrite('openLoop', input, view => view.loopJournal.openLoop(input)),
    appendLoop: input =>
      routedWrite('appendLoop', input, view => view.loopJournal.appendLoop(input)),
    loadLoop: input => routedView('loadLoop', input, view => view.loopJournal.loadLoop(input)),
  }
  const status: ReadExecutionStatus<P> = input =>
    routedView('status', input, view => view.status(input))

  const entries: AgentJournalEntries<P> = {
    record: input => routedWrite('record', input, view => view.entries.record(input)),
    read: input => routedView('entries.read', input, view => view.entries.read(input)),
    receivedOf: input =>
      routedView('entries.receivedOf', input, view => view.entries.receivedOf(input)),
  }

  const adoptedRequests = adoptedRequestsOf<P>({
    stopped: () => closed,
    sessionAccessCheck: options.sessionAccessCheck,
    journals,
  })

  const received: AgentReceivedCommits<P, ContentBlock> = {
    commit: input => routedWrite('received', input, view => view.received.commit(input)),
    query: input => routedView('received.query', input, view => view.received.query(input)),
  }

  const { targets, toolTargets } = receptionTargetsOf(options, routeOf)

  const stopped = () => fail<Failure>(unavailable('the agentJournal plugin has stopped'))
  const materials: Materials<P> = {
    preserve(input) {
      if (closed) return Promise.resolve(stopped())
      const { execution } = input
      return routedView('preserve', { tenant: input.tenant, execution }, view =>
        view.materials.preserve(input),
      )
    },
    read: async input =>
      closed ? stopped() : sourced(journals, 'materials.read', input, m => m.read(input)),
    describe: async input =>
      closed ? stopped() : sourced(journals, 'materials.describe', input, m => m.describe(input)),
  }

  const compactionInputs = createSqlCompactionInputs({
    ...options,
    async sessionOf(input) {
      const route = await routeOf(input, 'compaction-input')
      return 'failure' in route ? route : succeed(route.ok.session)
    },
  })

  return {
    journal,
    loopJournal,
    status,
    entries,
    materials,
    received,
    targets,
    toolTargets,
    adoptedRequests,
    ...bySessionOf(journals),
    compactionInputs,
    close(): void {
      closed = true
      routes.clear()
    },
  }
}

export type AgentJournalProviderConfig = Readonly<{
  combinationVersion: string
  manifestDigest: string
  routeCacheEntries?: number
}>

type Issue = Readonly<{ message: string; path: readonly string[] }>

function parseConfig(
  value: unknown,
): Readonly<{ value: AgentJournalProviderConfig }> | Readonly<{ issues: readonly Issue[] }> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return { issues: [{ message: 'the configuration must be an object', path: [] }] }
  const { combinationVersion, manifestDigest, routeCacheEntries } = value as Record<string, unknown>
  const issues: Issue[] = []
  if (typeof combinationVersion !== 'string' || combinationVersion === '')
    issues.push({ message: 'a non-empty string', path: ['combinationVersion'] })
  if (typeof manifestDigest !== 'string' || !/^[0-9a-f]{64}$/.test(manifestDigest))
    issues.push({ message: 'a lowercase hex SHA-256', path: ['manifestDigest'] })
  if (
    routeCacheEntries !== undefined &&
    (typeof routeCacheEntries !== 'number' ||
      !Number.isSafeInteger(routeCacheEntries) ||
      routeCacheEntries < 1)
  )
    issues.push({ message: 'a positive integer', path: ['routeCacheEntries'] })
  if (issues.length > 0) return { issues }
  return {
    value: {
      combinationVersion: combinationVersion as string,
      manifestDigest: manifestDigest as string,
      ...(routeCacheEntries === undefined
        ? {}
        : { routeCacheEntries: routeCacheEntries as number }),
    },
  }
}

const configSchema = {
  '~standard': {
    version: 1 as const,
    vendor: 'session-adapters',
    validate: parseConfig,
  },
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * A write call of the session-log Journal answered successfully. The sender dispatches after
     * the write and does not wait for listeners; a listener that fails does not change the answer.
     * It is a wake-up only, not a source of fact: a subscriber reads the log itself, and a missed
     * event is recovered by its own scan.
     *
     * @mode parallel
     * @param tenant - the tenant that owns the session.
     * @param session - the session whose log the call wrote.
     * @param execution - the execution the call named.
     */
    'session-adapters/agent-published'(
      tenant: TenantId,
      session: SessionId,
      execution: AgentExecutionId,
    ): void
  }
}

class SessionLogLoopJournal extends LoopJournalService<unknown> {
  readonly openLoop: AgentLoopJournal<unknown>['openLoop']
  readonly appendLoop: AgentLoopJournal<unknown>['appendLoop']
  readonly loadLoop: AgentLoopJournal<unknown>['loadLoop']

  constructor(ctx: Context, loop: AgentLoopJournal<unknown>) {
    super(ctx)
    this.openLoop = loop.openLoop
    this.appendLoop = loop.appendLoop
    this.loadLoop = loop.loadLoop
  }
}

class SessionLoopGraphs extends LoopGraphsService<unknown> {
  readonly read: LoopGraphs<unknown>['read']

  constructor(ctx: Context, graphs: LoopGraphs<unknown>) {
    super(ctx)
    this.read = graphs.read
  }
}

class SessionLogJournalEntries extends AgentJournalEntriesService<unknown> {
  readonly record: AgentJournalEntries<unknown>['record']
  readonly read: AgentJournalEntries<unknown>['read']
  readonly receivedOf: AgentJournalEntries<unknown>['receivedOf']

  constructor(ctx: Context, entries: AgentJournalEntries<unknown>) {
    super(ctx)
    this.record = entries.record
    this.read = entries.read
    this.receivedOf = entries.receivedOf
  }
}

class SessionLogMaterials extends AgentMaterialsService<unknown, ContentBlock> {
  readonly preserve: Materials<unknown>['preserve']
  readonly read: Materials<unknown>['read']
  readonly describe: Materials<unknown>['describe']

  constructor(ctx: Context, materials: Materials<unknown>) {
    super(ctx)
    this.preserve = materials.preserve
    this.read = materials.read
    this.describe = materials.describe
  }
}

class SessionLogCompactionInputs extends CompactionInputStoreService<unknown> {
  readonly freeze: CompactionInputStore<unknown>['freeze']
  readonly read: CompactionInputStore<unknown>['read']

  constructor(ctx: Context, inputs: CompactionInputStore<unknown>) {
    super(ctx)
    this.freeze = inputs.freeze
    this.read = inputs.read
  }
}

class SessionLogReceivedCommits extends AgentReceivedCommitsService<unknown, ContentBlock> {
  readonly commit: AgentReceivedCommits<unknown, ContentBlock>['commit']
  readonly query: AgentReceivedCommits<unknown, ContentBlock>['query']

  constructor(ctx: Context, received: AgentReceivedCommits<unknown, ContentBlock>) {
    super(ctx)
    this.commit = received.commit
    this.query = received.query
  }
}

class SessionLogReceivedRecords extends AgentReceivedRecordsService<unknown> {
  readonly query: AgentReceivedRecords<unknown>['query']

  constructor(ctx: Context, received: AgentReceivedCommits<unknown, ContentBlock>) {
    super(ctx)
    this.query = received.query
  }
}

class SessionLogReceptionTargets extends ModelReceptionTargetsService<unknown> {
  readonly forExecution: ModelReceptionTargets<unknown>['forExecution']
  readonly resolve: ModelReceptionTargets<unknown>['resolve']

  constructor(ctx: Context, targets: ModelReceptionTargets<unknown>) {
    super(ctx)
    this.forExecution = targets.forExecution
    this.resolve = targets.resolve
  }
}

class SessionLogToolReceptionTargets extends ToolReceptionTargetsService<unknown> {
  readonly forExecution: ToolReceptionTargets<unknown>['forExecution']
  readonly resolve: ToolReceptionTargets<unknown>['resolve']

  constructor(ctx: Context, targets: ToolReceptionTargets<unknown>) {
    super(ctx)
    this.forExecution = targets.forExecution
    this.resolve = targets.resolve
  }
}

type TenantOpening = (
  at: Readonly<{ tenant: TenantId; tenantText: string }>,
) => Promise<Outcome<DomainRef, Failure>>

const unopened = (diagnostic: string): SessionExecutionLogOpened => ({
  kind: 'unavailable',
  diagnostic,
})

const unread = (diagnostic: string) => ({ kind: 'unavailable', diagnostic }) as const

class SessionLogExecutionLog extends SessionExecutionLogService {
  readonly openTenant: SessionExecutionLog['openTenant']
  readonly unsettled: SessionExecutionLog['unsettled']

  constructor(ctx: Context, open: TenantOpening, where: JournalStateSource) {
    super(ctx)
    let active = true
    ctx.effect(() => () => {
      active = false
    })
    this.openTenant = async tenant => {
      const text = tenantCodec.encode(tenant)
      if (!active) return unopened('the agentJournal plugin has stopped')
      if (!text.ok) return unopened('the tenant does not encode')
      const opened = await open({ tenant, tenantText: text.value })
      if ('ok' in opened) return { kind: 'opened' }
      const { failure } = opened
      return unopened(failure.kind === 'unavailable' ? failure.diagnostic : failure.kind)
    }
    this.unsettled = async (tenant, session) => {
      const text = tenantCodec.encode(tenant)
      if (!active) return unread('the agentJournal plugin has stopped')
      if (!text.ok) return unread('the tenant does not encode')
      const domain = await open({ tenant, tenantText: text.value })
      if ('failure' in domain) {
        const { failure } = domain
        return unread(failure.kind === 'unavailable' ? failure.diagnostic : failure.kind)
      }
      const scope = { tenant: text.value, session }
      const own = await resolveSessionDomain(where, text.value, session)
      if (own.kind === 'unavailable') return unread(own.diagnostic)
      const read = await readOpenExecutions(readerOf(ctx.storage, own.domain), scope, 'settled')
      return read.kind === 'unavailable' ? read : { kind: 'read', executions: read.executions }
    }
  }
}

class SessionLogRequestContents extends SessionRequestContentsService<unknown> {
  readonly keep: SessionRequestContents<unknown>['keep']
  readonly read: SessionRequestContents<unknown>['read']

  constructor(ctx: Context, contents: SessionRequestContents<unknown>) {
    super(ctx)
    this.keep = contents.keep
    this.read = contents.read
  }
}

class SessionLogAdoptedRequests extends SessionAdoptedRequestsService<unknown> {
  readonly readAdoptedRequest: SessionAdoptedRequests<unknown>['readAdoptedRequest']
  readonly readRequestChoices: SessionAdoptedRequests<unknown>['readRequestChoices']

  constructor(ctx: Context, requests: SessionAdoptedRequests<unknown>) {
    super(ctx)
    this.readAdoptedRequest = requests.readAdoptedRequest
    this.readRequestChoices = requests.readRequestChoices
  }
}

const notInstalled = (what: string) =>
  Promise.resolve(fail({ kind: 'unavailable' as const, diagnostic: `${what} is not installed` }))

function stoppedWith(ctx: Context): () => boolean {
  let stopped = false
  ctx.effect(() => () => void (stopped = true))
  return () => stopped
}

const JOURNAL_INJECT: Readonly<Record<string, unknown>> = {
  [storageKey]: null,
  [tenantDomainLookupKey]: null,
  [sessionAccessCheckKey]: null,
}

// Telling the model reads Runtime Context as the model, with the eligibility the scope holder hands over.
const REMINDING_INJECT: Readonly<Record<string, unknown>> = {
  ...JOURNAL_INJECT,
  [runtimeContextKey]: { consumer: 'model' },
  [runtimeContextReaderEligibilityKey]: null,
}

export class SessionLogAgentJournalProvider extends AgentJournalService<unknown> {
  static readonly inject: Readonly<Record<string, unknown>> = JOURNAL_INJECT
  static readonly Config = configSchema

  readonly capabilities: AgentJournal<unknown>['capabilities']
  readonly attach: AgentJournal<unknown>['attach']
  readonly detach: AgentJournal<unknown>['detach']
  readonly submit: AgentJournal<unknown>['submit']
  readonly control: AgentJournal<unknown>['control']
  readonly acknowledge: AgentJournal<unknown>['acknowledge']
  readonly abandon: AgentJournal<unknown>['abandon']
  readonly recordResult: AgentJournal<unknown>['recordResult']
  readonly recordControl: AgentJournal<unknown>['recordControl']
  readonly inputs: AgentJournal<unknown>['inputs']
  readonly reach: AgentJournal<unknown>['reach']
  readonly query: AgentJournal<unknown>['query']
  readonly inputAcceptance: AgentJournal<unknown>['inputAcceptance']
  readonly output: AgentJournal<unknown>['output']

  constructor(
    ctx: Context,
    config: AgentJournalProviderConfig,
    report?: SessionLogJournalOptions<unknown>['report'],
    descriptors?: DescriptorCatalog,
    directory?: StepDirectory<unknown>,
    writerGeneration?: string,
  ) {
    super(ctx)
    const logger = ctx.logger(LOGGER)
    const logged: NonNullable<SessionLogJournalOptions<unknown>['report']> = item => {
      const line = `publication ${item.method} of ${item.execution} (operation ${String(item.operation)}): ${item.outcome}, ${String(item.recordBytes)} bytes of Agent records, ${String(item.bytes)} in all`
      if (item.outcome === 'unavailable' || item.outcome === 'commit-unknown')
        logger.warn(`${line}: ${String(item.diagnostic)}`)
      else logger.debug(line)
    }
    const sessionDomainLookup: SessionDomainLookup | undefined = ctx.get(
      sessionDomainLookupKey,
      false,
    )
    const routed = createExecutionRoutedJournal<unknown>({
      derived: { admission: kind => ctx.get(sessionDerivedInputsKey)?.admission(kind) ?? null },
      published: (tenant, session, execution) =>
        announcePublished(ctx, line => logger.warn(line), { tenant, session, execution }),
      fault: diagnostic => logger.error(diagnostic),
      report: report ?? logged,
      handoffsLifted: handoffsLiftedIn(ctx),
      ...(descriptors === undefined
        ? {}
        : {
            reminders: createModelReminders<unknown>({
              inspectHistory: (input, scopes) =>
                ctx.get(sessionModelHistoryReadinessKey, false)?.qualify(input, scopes) ??
                notInstalled('workspace history inspection'),
              qualifyHistory: (input, scopes) =>
                directory?.qualifyHistory?.(input, scopes) ??
                Promise.resolve(
                  scopes.length === 0
                    ? succeed(undefined)
                    : fail({
                        kind: 'unavailable',
                        diagnostic: 'workspace guidance history qualification is not installed',
                      }),
                ),
              history: async ({ principal, tenant, session }, partition, previous) => {
                const history = ctx
                  .intercept(sessionKey, { caller: 'reader' })
                  .get(sessionKey, false)?.history
                if (history === undefined || session === undefined)
                  return fail({
                    kind: 'unavailable',
                    diagnostic: 'the Session model history reader is unavailable',
                  })
                return readGuidanceHistory(
                  history,
                  { principal, tenant, session },
                  partition,
                  previous,
                )
              },
              eligibility: {
                current: request => ctx[runtimeContextReaderEligibilityKey].current(request),
              },
              runtimeContext: { bind: eligibility => ctx[runtimeContextKey].bind(eligibility) },
              descriptors,
            }),
          }),
      ...(directory === undefined ? {} : { directory }),
      ...(writerGeneration === undefined ? {} : { writerGeneration }),
      storage: ctx.storage,
      tenantDomainLookup: ctx.tenantDomainLookup,
      ...(sessionDomainLookup === undefined ? {} : { sessionDomainLookup }),
      sessionAccessCheck: ctx.sessionAccessCheck,
      combination: {
        combinationVersion: config.combinationVersion,
        manifestDigest: config.manifestDigest,
      },
      ...(config.routeCacheEntries === undefined
        ? {}
        : { routeCacheEntries: config.routeCacheEntries }),
    })
    const journal = routed.journal
    this.capabilities = journal.capabilities
    this.attach = journal.attach
    this.detach = journal.detach
    this.submit = journal.submit
    this.control = journal.control
    this.acknowledge = journal.acknowledge
    this.abandon = journal.abandon
    this.recordResult = journal.recordResult
    this.recordControl = journal.recordControl
    this.inputs = journal.inputs
    this.reach = journal.reach
    this.query = journal.query
    this.inputAcceptance = journal.inputAcceptance
    this.output = journal.output
    new SessionModelHistoryReadiness(
      ctx,
      routed.ensureModelHistory,
      (input, scopes) =>
        directory?.inspectHistory?.(input, scopes) ??
        Promise.resolve(
          scopes.length === 0
            ? succeed([])
            : fail({
                kind: 'unavailable',
                diagnostic: 'workspace history qualification is not installed',
              }),
        ),
    )
    new SessionLogLoopJournal(ctx, routed.loopJournal)
    const where = {
      storage: ctx.storage,
      tenantDomainLookup: ctx.tenantDomainLookup,
      ...(sessionDomainLookup === undefined ? {} : { sessionDomainLookup }),
    }
    new SessionLoopGraphs(ctx, executionLoopGraphs(where))
    const kept = keptIn(where, 'the value is asked for without its session')
    new SessionKeptValues(ctx, input => readKeptValue(kept, input))
    new SessionExecutionStatus(ctx, routed.status)
    new SessionLogJournalEntries(ctx, routed.entries)
    new SessionLogMaterials(ctx, routed.materials)
    new SessionLogCompactionInputs(ctx, routed.compactionInputs)
    new SessionLogReceivedCommits(ctx, routed.received)
    new SessionLogReceivedRecords(ctx, routed.received)
    new SessionLogReceptionTargets(ctx, routed.targets)
    new SessionLogToolReceptionTargets(ctx, routed.toolTargets)
    new SessionLogAdoptedRequests(ctx, routed.adoptedRequests)
    const stopped = stoppedWith(ctx)
    ctx.on('session-cordis-contract/let-go', (tenant, session) => routed.letGo({ tenant, session }))
    const { combinationVersion, manifestDigest } = config
    const places = sessionPlacesOf(where)
    new SessionLogRequestContents(
      ctx,
      createRequestContents<unknown>({
        storage: ctx.storage,
        tenantDomainLookup: ctx.tenantDomainLookup,
        sessionAccessCheck: ctx.sessionAccessCheck,
        combination: { combinationVersion, manifestDigest },
        stopped,
        ...(places === undefined ? {} : { places }),
      }),
    )
    new SessionLogExecutionLog(ctx, routed.openTenant, where)
    ctx.effect(() => () => routed.close())
  }
}

export type SessionAgentJournalPluginInput = Readonly<{
  report?: SessionLogJournalOptions<unknown>['report']
  /** The blocks the model may be told; given, each step first tells the model the runtime context. */
  reminders?: Readonly<{ descriptors: DescriptorCatalog }>
  /** Given, each step first makes the working directory of the session the one in force. */
  workingDirectory?: (ctx: Context) => StepDirectory<unknown>
  writerGeneration?: (ctx: Context) => string
}>

export function createSessionAgentJournalPlugin(
  input: SessionAgentJournalPluginInput = {},
): typeof SessionLogAgentJournalProvider {
  const { report, reminders, workingDirectory, writerGeneration } = input
  return class SessionLogAgentJournalPlugin extends SessionLogAgentJournalProvider {
    static override readonly inject = reminders === undefined ? JOURNAL_INJECT : REMINDING_INJECT
    constructor(ctx: Context, config: AgentJournalProviderConfig) {
      super(
        ctx,
        config,
        report,
        reminders?.descriptors,
        workingDirectory?.(ctx),
        writerGeneration?.(ctx),
      )
    }
  }
}
