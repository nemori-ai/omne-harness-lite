import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  ContextBlockKey,
  EligibilityId,
  ReaderEligibilityRequest,
  ReaderEligibilityResult,
  RegistrationRevision,
  RuntimeContextOperations,
  ScopeRef,
} from '@omne-harness/runtime-context-contract'
import {
  RuntimeContextReaderEligibilityService,
  runtimeContextKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  CONTEXT_SCOPE_KINDS,
  contextScopesOf,
  type HistoryEntry,
  type SessionContextScope,
  type SessionId,
  type SessionRevision,
} from '@omne-harness/session-contract'
import type {
  SessionReplayFacts,
  SessionScopeLookup,
  SessionScopeLookupAnswer,
} from '@omne-harness/session-cordis-contract'
import {
  SessionReplayFactsService,
  SessionScopeLookupService,
  sessionKey,
} from '@omne-harness/session-cordis-contract/cordis'
import type { SessionCoordinatorPrincipalFailure } from './agent-drive.ts'
import { fold, upTo } from './context-commits.ts'
import { foldedSessions } from './context-folds.ts'
import { letGoWhenTold } from './context-let-go.ts'
import {
  describe,
  readEntries,
  recordReader,
  type ReadRecords,
  type SessionContextTranslation,
} from './context-record-log.ts'
import { readableBy, under, type ParentScope, type Registered } from './context-scope-readers.ts'
import {
  ScopeReplay,
  STOPPED,
  SYNCED,
  UNMINTED,
  type ScopesRead,
  type ScopeState,
  type Synced,
} from './context-replay.ts'
import { followedLog, holdsOpen, readThroughOf, sessionChains } from './followed-log.ts'

const LOGGER = 'session-adapters/context-holder'
const SCOPE_INDEX_ENTRIES = 4096
const SCOPE_MINTING_KINDS: readonly string[] = ['session.created', 'session.unarchived']
const PAGE_BYTES = 65536

export type { RecordedCommit } from './context-commits.ts'

export type { SessionContextTranslation } from './context-record-log.ts'

export type SessionContextHolderInput<P> = Readonly<{
  coordinator(
    input: Readonly<{ tenant: TenantId; session: SessionId }>,
  ): Promise<Outcome<P, SessionCoordinatorPrincipalFailure>>
  translation: SessionContextTranslation
  registrationApplied?(
    input: Readonly<{
      tenant: TenantId
      session: SessionId
      scope: ScopeRef
      keys: readonly ContextBlockKey[]
      ended: boolean
    }>,
  ): Promise<void>
  parentScope?: ParentScope
  scopeIndexEntries?: number
  pageBytes?: number
}>

type Bound = Readonly<{ tenant: TenantId; session: SessionId }>
type ScopeView =
  | Readonly<{ kind: 'unseen' }>
  | Readonly<{ kind: 'other-tenant' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'ended' }>
  | Readonly<{
      kind: 'open'
      bound: Bound
      recovery: number
      revision: RegistrationRevision
      final: ReadonlyMap<ContextBlockKey, Registered>
    }>

type Known = Extract<SessionScopeLookupAnswer, { kind: 'known' }>

interface ReplayFiber {
  recoverSession(bound: Bound, scope: ScopeRef, at?: SessionRevision): Promise<ScopeView>
  ensure(scope: ScopeRef, tenant: TenantId): Promise<ScopeView>
}

interface FactsFiber extends SessionScopeLookup, SessionReplayFacts {}

type Shared<P> = Readonly<{
  input: SessionContextHolderInput<P>
  index: Map<string, Bound>
  known: Map<string, Known>
  link: {
    replay: ReplayFiber | undefined
    facts: FactsFiber | undefined
    /** Drops the eligibilities handed out in a scope this process let go. */
    forget?: (scope: string) => void
  }
  recoveries: { next: number }
  learning: Set<Promise<void>>
  indexing: Map<string, Promise<Outcome<void, string>>>
  unindexed: Map<string, Readonly<{ bound: Bound; diagnostic: string }>>
}>

function tenantText(tenant: TenantId): string | undefined {
  const encoded = tenantCodec.encode(tenant)
  return encoded.ok ? encoded.value : undefined
}

type Logger = ReturnType<Context['logger']>

async function principalOf<P>(
  input: SessionContextHolderInput<P>,
  bound: Bound,
): Promise<Outcome<P, string>> {
  try {
    const answer = await input.coordinator(bound)
    return 'ok' in answer
      ? answer
      : fail(`the coordinator principal is not available: ${answer.failure.kind}`)
  } catch (cause) {
    return fail(`the coordinator principal source threw: ${describe(cause)}`)
  }
}

function setNewest<K, V>(map: Map<K, V>, key: K, value: V, limit: number): void {
  map.delete(key)
  map.set(key, value)
  while (map.size > limit) {
    const oldest = map.keys().next()
    if (oldest.done === true) break
    map.delete(oldest.value)
  }
}

function remember<P>(shared: Shared<P>, scope: string, bound: Bound): void {
  setNewest(shared.index, scope, bound, shared.input.scopeIndexEntries ?? SCOPE_INDEX_ENTRIES)
}

function sessionKeyOf(bound: Bound): string | undefined {
  const tenant = tenantText(bound.tenant)
  return tenant === undefined ? undefined : JSON.stringify([tenant, bound.session])
}

function scopesReader<P>(ctx: Context, shared: Shared<P>): ScopesRead {
  const pageBytes = shared.input.pageBytes ?? PAGE_BYTES
  return async bound => {
    const principal = await principalOf(shared.input, bound)
    if ('failure' in principal) return principal
    const access = { principal: principal.ok, tenant: bound.tenant, session: bound.session }
    const entries: HistoryEntry[] = []
    for (const kind of CONTEXT_SCOPE_KINDS) {
      const read = await readEntries(ctx, access, { kinds: [kind], pageBytes, after: null })
      if ('failure' in read) return read
      entries.push(...read.ok)
    }
    try {
      return contextScopesOf(bound, entries)
    } catch (cause) {
      return fail(`the scope bindings could not be folded: ${describe(cause)}`)
    }
  }
}

function learnKnown<P>(shared: Shared<P>, bound: Bound, scopes: readonly SessionContextScope[]) {
  const limit = shared.input.scopeIndexEntries ?? SCOPE_INDEX_ENTRIES
  for (const { scope, generation } of scopes)
    setNewest(
      shared.known,
      scope,
      { kind: 'known', tenant: bound.tenant, session: bound.session, generation },
      limit,
    )
}

function indexScopes<P>(
  shared: Shared<P>,
  bound: Bound,
  key: string,
  read: ScopesRead,
  fresh: boolean,
): Promise<Outcome<void, string>> {
  const running = shared.indexing.get(key)
  if (running !== undefined && !fresh) return running
  const limit = shared.input.scopeIndexEntries ?? SCOPE_INDEX_ENTRIES
  const indexed = (async (): Promise<Outcome<void, string>> => {
    let scopes: Outcome<readonly SessionContextScope[], string>
    try {
      scopes = await read(bound)
    } catch (cause) {
      scopes = fail(`the scope read threw: ${describe(cause)}`)
    }
    if ('failure' in scopes) {
      setNewest(shared.unindexed, key, { bound, diagnostic: scopes.failure }, limit)
      return scopes
    }
    learnKnown(shared, bound, scopes.ok)
    for (const binding of scopes.ok)
      if (binding.ended === null) remember(shared, binding.scope, bound)
    shared.unindexed.delete(key)
    return succeed(undefined)
  })()
  shared.indexing.set(key, indexed)
  void indexed.finally(() => {
    if (shared.indexing.get(key) === indexed) shared.indexing.delete(key)
  })
  return indexed
}

const recordsOf = <P>(ctx: Context, { input }: Shared<P>, logger: Logger): ReadRecords<P> =>
  recordReader(ctx, {
    translation: input.translation,
    pageBytes: input.pageBytes ?? PAGE_BYTES,
    principalOf: bound => principalOf(input, bound),
    defect: line => logger.error(line),
  })

function viewOfState(state: ScopeState | undefined, closed: boolean, bound: Bound): ScopeView {
  if (closed) return STOPPED
  if (state === undefined)
    return { kind: 'unavailable', diagnostic: 'the session log holds no record of the scope' }
  switch (state.phase) {
    case 'failed':
      return { kind: 'unavailable', diagnostic: 'the recovery of the scope did not complete' }
    case 'ended':
      return { kind: 'ended' }
    case 'open':
      return {
        kind: 'open',
        bound,
        recovery: state.recovery,
        revision: state.revision,
        final: state.final,
      }
    default: {
      const exhaustive: never = state
      return exhaustive
    }
  }
}

async function locateScope<P>(
  shared: Shared<P>,
  settled: () => Promise<void>,
  readScopes: ScopesRead,
  scope: ScopeRef,
  tenant: TenantId,
): Promise<Bound | Readonly<{ diagnostic: string }> | undefined> {
  const { index } = shared
  await Promise.all([settled(), ...shared.learning])
  const found = index.get(scope.ref)
  if (found !== undefined) return found
  const failures: string[] = []
  for (const [key, { bound }] of Array.from(shared.unindexed)) {
    if (!tenantEquals(bound.tenant, tenant)) continue
    const indexed = await indexScopes(shared, bound, key, readScopes, false)
    if ('failure' in indexed) failures.push(indexed.failure)
  }
  const after = index.get(scope.ref)
  if (after !== undefined || failures.length === 0) return after
  return {
    diagnostic: `the open scopes of a session could not be indexed: ${failures.join('; ')}`,
  }
}

function startReplay<P>(ctx: Context, shared: Shared<P>): void {
  const holder: RuntimeContextOperations<unknown> = ctx[runtimeContextKey]
  const logger = ctx.logger(LOGGER)
  const { index, input } = shared
  const readRecords = recordsOf(ctx, shared, logger)
  const readScopes = scopesReader(ctx, shared)
  const { serialize, settled } = sessionChains()
  const followed = followedLog()
  let closed = false
  const replay = new ScopeReplay<P>({
    holder,
    logger,
    readRecords,
    readScopes,
    keyOf: sessionKeyOf,
    under: (scope, tenant) => under(input.parentScope, scope, tenant),
    remember: (ref, bound) => remember(shared, ref, bound),
    nextRecovery: () => ++shared.recoveries.next,
    ...(input.registrationApplied === undefined ? {} : { applied: input.registrationApplied }),
    stopped: () => closed,
  })
  const { states, settledThrough } = replay

  const locate = (scope: ScopeRef, tenant: TenantId) =>
    locateScope(shared, settled, readScopes, scope, tenant)
  const viewOf = (scope: ScopeRef, bound: Bound) =>
    viewOfState(states.get(scope.ref), closed, bound)
  const readThrough = readThroughOf(
    followed,
    serialize,
    bound => replay.sync(bound),
    SYNCED as Synced,
  )

  const fiber: ReplayFiber = {
    async recoverSession(bound, scope, at) {
      if (closed) return STOPPED
      const key = sessionKeyOf(bound)
      if (key === undefined) return UNMINTED
      const owned = (owner = index.get(scope.ref)): boolean =>
        owner?.session === bound.session && tenantEquals(owner.tenant, bound.tenant)
      // An open scope replayed here is current once the log has been read through the revision the step begins on.
      if (owned() && states.get(scope.ref)?.phase === 'open') {
        const synced = at === undefined ? SYNCED : await readThrough(bound, key, at, 0n)
        return synced.kind === 'synced' ? fiber.ensure(scope, bound.tenant) : synced
      }
      const indexed = await indexScopes(shared, bound, key, readScopes, true)
      if ('failure' in indexed) return { kind: 'unavailable', diagnostic: indexed.failure }
      const view = owned() ? await fiber.ensure(scope, bound.tenant) : ({ kind: 'unseen' } as const)
      if (at !== undefined && view.kind === 'open') followed.follow(key, at)
      return view
    },
    async ensure(scope, tenant) {
      if (closed) return STOPPED
      let bound = index.get(scope.ref)
      if (bound === undefined) {
        const located = await locate(scope, tenant)
        if (located === undefined) return { kind: 'unseen' }
        if ('diagnostic' in located) return { kind: 'unavailable', diagnostic: located.diagnostic }
        bound = located
      }
      if (!tenantEquals(bound.tenant, tenant)) return { kind: 'other-tenant' }
      const key = sessionKeyOf(bound)
      if (key === undefined) return UNMINTED
      const known = states.get(scope.ref)
      if (known === undefined || known.phase === 'failed') {
        const target = bound
        const result = await serialize(key, () => replay.syncFor(target, scope))
        if (result.kind !== 'synced') return result
      }
      return viewOf(scope, bound)
    },
  }

  ctx.on('session-cordis-contract/committed', (tenant, session, revision, _source, kinds) => {
    if (closed) return
    const bound = { tenant, session }
    const key = sessionKeyOf(bound)
    if (key === undefined) return
    // A notice past the next revision says another process committed in between: what it wrote is read here too.
    const skipped = holdsOpen(index, states, bound) && followed.behind(key, revision, 1n)
    if (!skipped && !kinds.some(kind => input.translation.kinds.includes(kind)))
      return followed.follow(key, revision)
    return readThrough(bound, key, revision, skipped ? 1n : -1n).then(
      () => undefined,
      cause => logger.warn(`the sync of a session failed: ${describe(cause)}`),
    )
  })
  letGoWhenTold(ctx, {
    index,
    states,
    serialize,
    followed,
    settledThrough,
    keyOf: sessionKeyOf,
    coordinator: bound => principalOf(input, bound),
    parentScope: input.parentScope,
    forget: ref => shared.link.forget?.(ref),
    stopped: () => closed,
    warn: line => logger.warn(line),
  })
  ctx.effect(() => {
    shared.link.replay = fiber
    return () => {
      closed = true
      if (shared.link.replay === fiber) shared.link.replay = undefined
    }
  })
}

const UNAVAILABLE = { kind: 'unavailable' } as const
const UNKNOWN = { kind: 'unknown' } as const

class SessionReplayFactsProvider extends SessionReplayFactsService {
  readonly stepCommittedBlocks: SessionReplayFacts['stepCommittedBlocks']
  constructor(scope: Context, fiber: FactsFiber) {
    super(scope)
    this.stepCommittedBlocks = (target, through) => fiber.stepCommittedBlocks(target, through)
  }
}

class SessionScopeLookupProvider extends SessionScopeLookupService {
  readonly lookup: SessionScopeLookup['lookup']
  constructor(scope: Context, fiber: FactsFiber) {
    super(scope)
    this.lookup = target => fiber.lookup(target)
  }
}

type HistoryLink<P> = {
  read: ReadRecords<P> | undefined
  scopes: ScopesRead | undefined
}

function createFactsHistoryPlugin<P>(shared: Shared<P>, link: HistoryLink<P>) {
  return {
    name: 'session-ad03-facts-history',
    inject: { [sessionKey]: { caller: 'reader' as const } },
    apply(sub: Context) {
      const read = recordsOf(sub, shared, sub.logger(LOGGER))
      const scopes = scopesReader(sub, shared)
      link.read = read
      link.scopes = scopes
      sub.effect(() => () => {
        if (link.read === read) link.read = undefined
        if (link.scopes === scopes) link.scopes = undefined
      })
    },
  }
}

async function startFacts<P>(ctx: Context, shared: Shared<P>): Promise<void> {
  const logger = ctx.logger(LOGGER)
  const { index, input } = shared
  const history: HistoryLink<P> = { read: undefined, scopes: undefined }
  const NOT_RUNNING = 'the history sub-plugin of the facts plugin is not running'
  const readRecords: ReadRecords<P> = (bound, after) =>
    history.read?.(bound, after) ??
    Promise.resolve({ kind: 'unavailable', diagnostic: NOT_RUNNING })
  const folds = foldedSessions(readRecords, sessionKeyOf)
  const readScopes: ScopesRead = async bound => {
    const answer = await (history.scopes?.(bound) ?? Promise.resolve(fail(NOT_RUNNING)))
    return closed ? fail('the facts plugin has stopped') : answer
  }
  const learning = shared.learning
  const scoped = new Map<string, true>()
  let closed = false

  async function learnRecords(bound: Bound): Promise<void> {
    const read = await folds.current(bound, scopes => [...scopes.keys()])
    if ('failure' in read) logger.warn(`the scopes of a session were not indexed: ${read.failure}`)
    else if (!closed) for (const ref of read.ok) remember(shared, ref, bound)
  }

  async function learnScopes(bound: Bound, key: string, minted: boolean): Promise<void> {
    const indexed = await indexScopes(shared, bound, key, readScopes, minted)
    if ('failure' in indexed) {
      logger.warn(`the open scopes of a session were not indexed: ${indexed.failure}`)
      return
    }
    setNewest(scoped, key, true, input.scopeIndexEntries ?? SCOPE_INDEX_ENTRIES)
  }

  const answers: FactsFiber = {
    async lookup(scope) {
      if (closed) return UNAVAILABLE
      const kept = shared.known.get(scope.ref)
      if (kept !== undefined) return kept
      let bound = index.get(scope.ref)
      if (bound === undefined) {
        await Promise.all(learning)
        bound = index.get(scope.ref)
      }
      if (closed) return UNAVAILABLE
      if (bound === undefined) return UNKNOWN
      const scopes = await readScopes(bound)
      if (closed) return UNAVAILABLE
      if ('failure' in scopes) {
        logger.warn(`the scope lookup: ${scopes.failure}`)
        return UNAVAILABLE
      }
      learnKnown(shared, bound, scopes.ok)
      return shared.known.get(scope.ref) ?? UNKNOWN
    },
    async stepCommittedBlocks(scope, through) {
      if (closed) return UNAVAILABLE
      const bound = index.get(scope.ref)
      if (bound === undefined) return UNAVAILABLE
      const read = await folds.current(bound, scopes => {
        const folding = scopes.get(scope.ref)
        if (through === null) return []
        return folding?.last?.commit === through.commit ? folding.stepCommitted() : undefined
      })
      if ('failure' in read || closed) return UNAVAILABLE
      if (read.ok !== undefined) return { kind: 'known', keys: read.ok }
      const all = await readRecords(bound, null)
      if (all.kind === 'unavailable' || closed) return UNAVAILABLE
      const records = upTo(all.scopes.get(scope.ref)?.records ?? [], through)
      if (records === undefined) return UNKNOWN
      return { kind: 'known', keys: fold(records).stepCommitted() }
    },
  }
  const fiber: FactsFiber = {
    lookup: async scope => {
      try {
        return await answers.lookup(scope)
      } catch {
        return UNAVAILABLE
      }
    },
    stepCommittedBlocks: async (scope, through) => {
      try {
        return await answers.stepCommittedBlocks(scope, through)
      } catch {
        return UNAVAILABLE
      }
    },
  }

  new SessionReplayFactsProvider(ctx, fiber)
  new SessionScopeLookupProvider(ctx, fiber)

  ctx.on('session-cordis-contract/committed', (tenant, session, _revision, _source, kinds) => {
    if (closed) return
    const bound = { tenant, session }
    const key = sessionKeyOf(bound)
    const minted = kinds.some(kind => SCOPE_MINTING_KINDS.includes(kind))
    const recorded = kinds.some(kind => input.translation.kinds.includes(kind))
    const scoping = key !== undefined && (minted || !scoped.has(key))
    if (!recorded && !scoping) return
    const work = Promise.all([
      recorded ? learnRecords(bound) : undefined,
      key !== undefined && scoping ? learnScopes(bound, key, minted) : undefined,
    ]).then(
      () => undefined,
      cause => logger.warn(`the scopes of a session were not indexed: ${describe(cause)}`),
    )
    learning.add(work)
    void work.finally(() => learning.delete(work))
    return work
  })
  ctx.on('session-cordis-contract/let-go', (tenant, session) => folds.forget({ tenant, session }))
  ctx.effect(() => {
    shared.link.facts = fiber
    return () => {
      closed = true
      if (shared.link.facts === fiber) shared.link.facts = undefined
    }
  })
  await ctx.plugin(createFactsHistoryPlugin(shared, history))
}

type Held = Readonly<{
  principal: unknown
  eligibility: EligibilityId
  recovery: number
  revision: RegistrationRevision
}>

function same(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true
  if (typeof left !== 'object' || typeof right !== 'object' || left === null || right === null)
    return false
  if (Array.isArray(left) !== Array.isArray(right)) return false
  const a = Object.entries(left)
  const b = new Map<string, unknown>(Object.entries(right))
  return a.length === b.size && a.every(([name, value]) => b.has(name) && same(value, b.get(name)))
}

class SessionReaderEligibilityProvider<P> extends RuntimeContextReaderEligibilityService<unknown> {
  private readonly scope: Context
  private readonly shared: Shared<P>
  private readonly held = new Map<string, Held[]>()
  private readonly issuing = new Map<string, Promise<unknown>>()
  private closed = false

  constructor(scope: Context, shared: Shared<P>) {
    super(scope)
    this.scope = scope
    this.shared = shared
    const forget = (ref: string): void => {
      for (const key of this.held.keys()) if (key.startsWith(`${ref}\u0000`)) this.held.delete(key)
    }
    scope.effect(() => {
      shared.link.forget = forget
      return () => {
        this.closed = true
        this.held.clear()
        if (shared.link.forget === forget) delete shared.link.forget
      }
    })
  }

  async current(request: ReaderEligibilityRequest<unknown>): Promise<ReaderEligibilityResult> {
    const down = (diagnostic: string): ReaderEligibilityResult => ({
      kind: 'unavailable',
      diagnostic,
    })
    if (this.closed) return down('the holder plugin has stopped')
    const fiber = this.shared.link.replay
    if (fiber === undefined) return down('the replay sub-plugin is not running')
    const view = await fiber.ensure(request.scope, request.tenant)
    switch (view.kind) {
      case 'unseen':
        return down('the holder has not seen this scope in the session log')
      case 'other-tenant':
        return { kind: 'refused' }
      case 'unavailable':
        return down(view.diagnostic)
      case 'ended':
        return { kind: 'absent' }
      case 'open':
        return this.once(`${request.scope.ref}\u0000${request.consumer}`, () =>
          this.issue(request, view),
        )
      default: {
        const exhaustive: never = view
        return exhaustive
      }
    }
  }

  private async once(
    key: string,
    task: () => Promise<ReaderEligibilityResult>,
  ): Promise<ReaderEligibilityResult> {
    const previous = this.issuing.get(key) ?? Promise.resolve()
    const next = previous.then(task, task)
    this.issuing.set(key, next)
    try {
      return await next
    } finally {
      if (this.issuing.get(key) === next) this.issuing.delete(key)
    }
  }

  private async issue(
    request: ReaderEligibilityRequest<unknown>,
    view: Extract<ScopeView, { kind: 'open' }>,
  ): Promise<ReaderEligibilityResult> {
    if (this.closed) return { kind: 'unavailable', diagnostic: 'the holder plugin has stopped' }
    const key = `${request.scope.ref}\u0000${request.consumer}`
    const list = this.held.get(key) ?? []
    const held = list.find(item => same(item.principal, request.principal))
    if (held !== undefined && held.recovery === view.recovery && held.revision === view.revision)
      return { kind: 'current', eligibility: held.eligibility }

    const readable = readableBy(view.final, request.consumer)
    let principal: Outcome<P, SessionCoordinatorPrincipalFailure>
    try {
      principal = await this.shared.input.coordinator(view.bound)
    } catch (cause) {
      return {
        kind: 'unavailable',
        diagnostic: `the coordinator principal threw: ${describe(cause)}`,
      }
    }
    if ('failure' in principal)
      return {
        kind: 'unavailable',
        diagnostic: `the coordinator principal is not available: ${principal.failure.kind}`,
      }
    let supersedes = held !== undefined && held.recovery === view.recovery ? held.eligibility : null
    for (;;) {
      let answer: Awaited<ReturnType<RuntimeContextOperations<unknown>['issueEligibility']>>
      try {
        answer = await this.scope[runtimeContextKey].issueEligibility(principal.ok, {
          supersedes,
          scope: under(this.shared.input.parentScope, request.scope, request.tenant),
          consumer: request.consumer,
          principal: request.principal,
          tenant: request.tenant,
          keys: readable.keys,
          bindings: readable.bindings,
          registrationRevision: view.revision,
        })
      } catch (cause) {
        return { kind: 'unavailable', diagnostic: `issueEligibility threw: ${describe(cause)}` }
      }
      if (this.closed) return { kind: 'unavailable', diagnostic: 'the holder plugin has stopped' }
      switch (answer.kind) {
        case 'issued':
          this.held.set(key, [
            ...list.filter(item => item !== held),
            {
              principal: request.principal,
              eligibility: answer.eligibility.id,
              recovery: view.recovery,
              revision: view.revision,
            },
          ])
          return { kind: 'current', eligibility: answer.eligibility.id }
        case 'refused':
          switch (answer.reason) {
            case 'unauthorized':
              return { kind: 'refused' }
            case 'scope-ended':
              return { kind: 'absent' }
            case 'supersedes-unknown':
              if (supersedes === null)
                return { kind: 'unavailable', diagnostic: 'issueEligibility: supersedes-unknown' }
              supersedes = null
              continue
            case 'closed':
            case 'replay-incomplete':
              return { kind: 'unavailable', diagnostic: `issueEligibility: ${answer.reason}` }
            default: {
              const exhaustive: never = answer.reason
              return exhaustive
            }
          }
        case 'unavailable':
          return {
            kind: 'unavailable',
            diagnostic: `issueEligibility: unavailable (${answer.cause})`,
          }
        case 'unknown':
          return { kind: 'unknown' }
        default: {
          const exhaustive: never = answer
          return exhaustive
        }
      }
    }
  }
}

export function createSessionContextHolder<P>(input: SessionContextHolderInput<P>) {
  const shared: Shared<P> = {
    input,
    index: new Map(),
    known: new Map(),
    link: { replay: undefined, facts: undefined },
    recoveries: { next: 0 },
    learning: new Set(),
    indexing: new Map(),
    unindexed: new Map(),
  }
  const replayFacts: SessionReplayFacts = {
    stepCommittedBlocks: (scope, through) =>
      shared.link.facts?.stepCommittedBlocks(scope, through) ?? Promise.resolve(UNAVAILABLE),
  }
  return {
    async recoverSession(
      bound: Bound & Readonly<{ scope: ScopeRef; at?: SessionRevision }>,
    ): Promise<Readonly<{ kind: 'ready' | 'absent' | 'unavailable' }>> {
      const replay = shared.link.replay
      if (replay === undefined) return { kind: 'unavailable' }
      try {
        const result = await replay.recoverSession(bound, bound.scope, bound.at)
        return {
          kind:
            result.kind === 'open' ? 'ready' : result.kind === 'ended' ? 'absent' : 'unavailable',
        }
      } catch {
        return { kind: 'unavailable' }
      }
    },
    holder: {
      name: 'session-ad03',
      inject: {
        [runtimeContextKey]: null,
        [sessionKey]: null,
      },
      apply(ctx: Context) {
        new SessionReaderEligibilityProvider(ctx, shared)
      },
    },
    replay: {
      name: 'session-ad03-replay',
      inject: {
        [runtimeContextKey]: null,
        [sessionKey]: { caller: 'reader' as const },
      },
      apply(ctx: Context) {
        startReplay(ctx, shared)
      },
    },
    facts: {
      name: 'session-ad03-facts',
      inject: {
        [sessionKey]: null,
      },
      async apply(ctx: Context) {
        await startFacts(ctx, shared)
      },
    },
    replayFacts,
  }
}
