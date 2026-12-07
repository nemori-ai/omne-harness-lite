import { UNIT_GATE_KEY, gateOf } from '../../unit-gate.ts'
import { symbols, type Context } from '@deepseek-ai/cordis'
import type { SystemActionAuthorization } from '@omne-harness/authorization'
import { tenantCodec, tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  mutationAccessRequest,
  type SessionAccessCheck,
  type SessionAccessRequest,
  type SessionCheckedAccess,
  type SessionDelegatedTransactions,
  type SessionFailure,
  type SessionListPage,
  type SessionPrincipalBindingSource,
  type SessionTransactionPort,
} from '@omne-harness/session-contract'
import type { SessionCursorSigning } from '@omne-harness/session-cordis-contract'
import {
  SessionDelegatedTransactionsService,
  SessionPrincipalBindingsService,
  SessionHistoryLogService,
  SessionScopeOwnersService,
  SessionSearchCursorsService,
  SessionTransactionPortService,
  sessionAccessCheckKey,
  sessionClockKey,
  sessionCursorSigningKey,
  sessionDelegatedTransactionsKey,
  sessionPrincipalBindingsKey,
  sessionHistoryLogKey,
  sessionScopeOwnersKey,
  sessionSearchCursorsKey,
  sessionTransactionsKey,
  sessionDerivedInputsKey,
  sessionInputSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { runtimeContextTenantScopeKey } from '@omne-harness/runtime-context-cordis-contract/cordis'
import { createIntakeBudgetReader } from '@omne-harness/session-adapters/cordis'
import { createSessionCommitNotifier } from '@omne-harness/session-cordis/cordis'
import {
  createSessionPrincipalBindings,
  createSearchCursorSeal,
  createSessionScopeOwners,
  createSessionSearchLog,
  createSessionStorage,
  registerSessionNotifier,
  registerSessionProjector,
  type SessionStorageOptions,
} from '@omne-harness/session-storage-sql'
import type {
  CombinationRegistrationV2,
  OwnerDomainAccess,
  SessionDomainLookup,
  SqlStorage,
  TenantDomainAccess,
  TenantDomainLookup,
  TenantDomains,
} from '@omne-harness/sql-contract'
import {
  SlotDomainLookupService,
  SessionDomainLookupService,
  type StorageSyncService,
  TenantDomainLookupService,
  TenantDomainsService,
  slotDomainLookupKey,
  storageKey,
  sessionDomainLookupKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { tenantScopePrincipalsKey } from '../../entry/tenant-scope-principals.ts'
import { OUTBOUND_GATE_KEY } from '../../outbound-gate.ts'
import { defineRow, type RowHandle } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import { storageCatalog } from '../storage/catalog.ts'
import { systemActionAuthorizationKey } from '../authorization/system-action-service.ts'
import { sessionPermissionBackendKey } from '../governance/session-permission-backend-service.ts'
import {
  TenantDomainRegistrationService,
  tenantDomainRegistrationKey,
} from '../governance/tenant-domain-registration-service.ts'
import { boundAccessCheck } from './bound.ts'
import { createDirectoryProjector } from './directory-projector.ts'
import {
  afterFirstSweep,
  createDirectoryReconciler,
  viewCatchUp,
  type DirectoryReconciler,
} from './directory-reconcile.ts'
import {
  SESSION_DOMAIN_PARTICIPANTS,
  TENANT_DOMAIN_PARTICIPANTS,
  compositeManifestDigest,
} from './composite.ts'
import { sessionStorageRowConfigSchema, type SessionStorageRowConfig } from './config.ts'
import { connectStorage } from '@omne-harness/sqlite-provider'
import { catchUpOnNotices } from './noticed-catch-up.ts'
import { keepTenantDirectory, keptByService } from './directory.ts'
import {
  DIRECTORY_UNREAD,
  openTenantDirectory,
  type RegisterOutcome,
  type TenantDirectory,
} from './tenant-directory.ts'
import { createTenantEnumeration } from './enumeration.ts'
import { createOwnerDomains } from './owner-domains.ts'

export const OWNER = 'apps/harness-server/session-storage'

// The pending limit is the tenant's setting, read through its scope; the size limit stays this row's.
function tenantBudgetOf(ctx: Context, config: SessionStorageRowConfig) {
  return createIntakeBudgetReader<unknown>({
    scope: () => ctx.get(runtimeContextTenantScopeKey),
    principal: async tenant => ctx.get(tenantScopePrincipalsKey)?.forTenant(tenant) ?? null,
    maxInputBytes: config.intakeLimits.maxInputBytes,
    report: diagnostic =>
      ctx.logger('session-storage').warn('the intake budget cannot be read: %s', diagnostic),
  })
}

const unavailable = (diagnostic: string): Outcome<never, SessionFailure> =>
  fail<SessionFailure>({ kind: 'unavailable', owner: OWNER, diagnostic })

function lateBoundCursorSigning(ctx: Context): SessionCursorSigning {
  const current = (): SessionCursorSigning | undefined => ctx.get(sessionCursorSigningKey)
  return {
    sign: payload => current()?.sign(payload) ?? Promise.resolve({ kind: 'unavailable' }),
    verify: input => current()?.verify(input) ?? Promise.resolve({ kind: 'unavailable' }),
  }
}

type RegisterEntry = Parameters<Parameters<typeof openTenantDirectory>[0]['register']>[0]

async function directoryStoreOf(ctx: Context, config: SessionStorageRowConfig) {
  if (config.directoryService === undefined) return keepTenantDirectory(config.directoryFile)
  const service = await connectStorage(config.directoryService.socket)
  ctx.effect(() => () => service.close(), 'session-storage.directory-service')
  return keptByService((topic, asking) => service.ask(topic, asking))
}

function registerWith(
  storage: SqlStorage,
  combination: Readonly<{ combinationVersion: string; manifestDigest: string }>,
  isOpen: () => boolean,
): (entry: RegisterEntry) => Promise<RegisterOutcome> {
  return async entry => {
    if (!isOpen()) return { kind: 'unavailable', diagnostic: 'session storage is stopping' }
    const input: CombinationRegistrationV2 = {
      scope: entry.domain.scope,
      transactionDomain: entry.domain.transactionDomain,
      combinationVersion: combination.combinationVersion,
      manifestDigest: combination.manifestDigest,
      participants: [...TENANT_DOMAIN_PARTICIPANTS],
    }
    let result = await storage.registerCombination(input)
    if (result.kind === 'unknown' && isOpen()) result = await storage.registerCombination(input)
    if (!isOpen()) return { kind: 'unavailable', diagnostic: 'session storage is stopping' }
    switch (result.kind) {
      case 'registered':
        return { kind: 'registered' }
      case 'rejected_before_accept':
        return {
          kind: 'unavailable',
          diagnostic: `registration rejected: ${result.reason}${result.diagnostic === null || result.diagnostic === result.reason ? '' : ` (${result.diagnostic})`}`,
        }
      case 'unknown':
        return { kind: 'unavailable', diagnostic: 'registration outcome unknown after one retry' }
    }
  }
}

type CommitInput<P> = Parameters<SessionTransactionPort<P>['commit']>[0]

function registeringOnCreate<P>(
  port: SessionTransactionPort<P>,
  directory: TenantDirectory,
  owners: OwnerDomainAccess,
  slot: string,
  authorize: (input: CommitInput<P>) => Promise<boolean>,
  listed: (tenant: string, session: string) => Promise<boolean>,
): SessionTransactionPort<P> {
  // The creator is told once the tenant lists the session. A creation whose place in the list was
  // lost is asked for again under its own identity, and its place is written then.
  const created = async (input: CommitInput<P>): Promise<Outcome<unknown, SessionFailure>> => {
    const answer = await port.commit(input)
    const text = tenantCodec.encode(input.command.input.tenant)
    if ('failure' in answer || !text.ok) return answer
    return (await listed(text.value, input.command.input.session))
      ? answer
      : unavailable('the session is created; the tenant list does not hold it yet')
  }
  const commit = async (input: CommitInput<P>): Promise<Outcome<unknown, SessionFailure>> => {
    const { command, access } = input
    if (
      command.kind === 'create' &&
      tenantEquals(access.tenant, command.input.tenant) &&
      access.session === command.input.session
    ) {
      const text = tenantCodec.encode(command.input.tenant)
      if (
        text.ok &&
        (await directory.standing(text.value)) !== 'held' &&
        (await authorize(input))
      ) {
        const registered = await directory.ensureRegistered(text.value)
        if (registered.kind === 'unavailable')
          return unavailable(`tenant domain registration: ${registered.diagnostic}`)
        const placed = await owners.slot({ tenant: text.value, slot })
        if (placed.kind !== 'ready')
          return unavailable(
            `slot domain registration: ${placed.kind === 'unavailable' ? placed.diagnostic : 'not registered'}`,
          )
      }
    }
    return command.kind === 'create' ? created(input) : port.commit(input)
  }
  return { ...port, commit: commit as SessionTransactionPort<P>['commit'] }
}

function boundCreateTenant<P>(request: SessionAccessRequest<P>): string | null {
  if (request.operation !== 'create') return null
  const { command } = request.target
  if (
    !tenantEquals(request.access.tenant, command.input.tenant) ||
    request.target.session !== command.input.session
  )
    return null
  const text = tenantCodec.encode(command.input.tenant)
  return text.ok ? text.value : null
}

function registeringAccess(directory: TenantDirectory, tenantText: string): TenantDomainAccess {
  return {
    ...directory.access,
    resolve: input =>
      input.tenant === tenantText
        ? directory.ensureRegistered(input.tenant)
        : directory.access.resolve(input),
  }
}

const DENIED_IN_VIEW = [
  'commitEntries',
  'commitLog',
  'pending',
  'references',
  'releasedScopes',
] as const

function boundTenantText<P>(request: SessionAccessRequest<P>): string | null {
  if (request.target.kind !== 'session' || !('tenant' in request.access)) return null
  const text = tenantCodec.encode(request.access.tenant)
  return text.ok ? text.value : null
}

function unregisteredTenantIsAbsent<P>(
  view: SessionTransactionPort<P>,
  directory: TenantDirectory,
  tenantText: string | null,
): SessionTransactionPort<P> {
  if (tenantText === null) return view
  const absent = (action: string) =>
    Promise.resolve(fail<SessionFailure>({ kind: 'denied', action }))
  const guard =
    <A extends unknown[], R>(action: string, call: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      const standing = await directory.standing(tenantText)
      if (standing === 'held') return call(...args)
      return (standing === 'absent' ? absent(action) : unavailable(DIRECTORY_UNREAD)) as Promise<R>
    }
  const commit = guard(
    'commit',
    (input: CommitInput<P>): Promise<Outcome<unknown, SessionFailure>> => view.commit(input),
  )
  return {
    ...view,
    commit: commit as SessionTransactionPort<P>['commit'],
    readWork: guard('readWork', view.readWork),
    readCurrentScope: guard('readCurrentScope', view.readCurrentScope),
    readCall: guard('readWork', view.readCall),
    readInput: guard('readInput', view.readInput),
    queryOperation: guard('queryOperation', view.queryOperation),
    queryControlOperation: guard('queryControlOperation', view.queryControlOperation),
    readModelSelection: guard('readModelSelection', view.readModelSelection),
    history: {
      begin: guard('history.begin', view.history.begin),
      next: guard('history.next', view.history.next),
      since: guard('history.since', view.history.since),
      readModelView: guard('history.readModelView', view.history.readModelView),
      readForkPoint: guard('history.readModelView', view.history.readForkPoint),
      readCompactionContext: guard(
        'history.readCompactionContext',
        view.history.readCompactionContext,
      ),
    },
  }
}

function emptyListWhenUnregistered<P>(
  port: SessionTransactionPort<P>,
  directory: TenantDirectory,
): SessionTransactionPort<P> {
  const inner = port.directory
  if (inner === undefined) return port
  const emptyWhenUnregistered =
    <I extends Readonly<{ tenant: TenantId }>>(
      read: (input: I) => Promise<Outcome<SessionListPage, SessionFailure>>,
    ) =>
    async (input: I) => {
      const answer = await read(input)
      if (!('failure' in answer) || answer.failure.kind !== 'unavailable') return answer
      const text = tenantCodec.encode(input.tenant)
      return text.ok && (await directory.standing(text.value)) === 'absent'
        ? succeed({ items: [], next: null, completeness: 'complete' as const })
        : answer
    }
  return {
    ...port,
    directory: {
      list: emptyWhenUnregistered(inner.list),
      listArchived: emptyWhenUnregistered(inner.listArchived),
    },
  }
}

function delegatedView(
  base: SessionStorageOptions<unknown>,
  directory: TenantDirectory,
  checked: SessionCheckedAccess<unknown>,
): SessionTransactionPort<unknown> {
  const creating = boundCreateTenant(checked.request)
  const view = createSessionStorage({
    ...base,
    ...(creating === null ? {} : { domains: registeringAccess(directory, creating) }),
    accessCheck: boundAccessCheck(checked),
  })
  const denied = (action: (typeof DENIED_IN_VIEW)[number]) => () =>
    Promise.resolve(fail<SessionFailure>({ kind: 'denied', action }))
  const bound: SessionTransactionPort<unknown> = {
    ...view,
    commitEntries: denied('commitEntries'),
    commitLog: denied('commitLog'),
    pending: denied('pending'),
    references: denied('references'),
    releasedScopes: denied('releasedScopes'),
  }
  const listed = emptyListWhenUnregistered(bound, directory)
  return creating === null
    ? unregisteredTenantIsAbsent(listed, directory, boundTenantText(checked.request))
    : listed
}

class SessionTransactionsImpl extends SessionTransactionPortService<unknown> {
  readonly commit: SessionTransactionPort<unknown>['commit']
  readonly readWork: SessionTransactionPort<unknown>['readWork']
  readonly readCurrentScope: SessionTransactionPort<unknown>['readCurrentScope']
  readonly readCall: SessionTransactionPort<unknown>['readCall']
  readonly readInput: SessionTransactionPort<unknown>['readInput']
  readonly queryOperation: SessionTransactionPort<unknown>['queryOperation']
  readonly queryControlOperation: SessionTransactionPort<unknown>['queryControlOperation']
  readonly readModelSelection: SessionTransactionPort<unknown>['readModelSelection']
  readonly commitEntries: SessionTransactionPort<unknown>['commitEntries']
  declare readonly commitLog?: NonNullable<SessionTransactionPort<unknown>['commitLog']>
  readonly history: SessionTransactionPort<unknown>['history']
  readonly pending: SessionTransactionPort<unknown>['pending']
  declare readonly directory?: NonNullable<SessionTransactionPort<unknown>['directory']>
  readonly references: SessionTransactionPort<unknown>['references']
  readonly releasedScopes: SessionTransactionPort<unknown>['releasedScopes']

  constructor(ctx: Context, port: SessionTransactionPort<unknown>) {
    super(ctx)
    this.commit = port.commit
    this.readWork = port.readWork
    this.readCurrentScope = port.readCurrentScope
    this.readCall = port.readCall
    this.readInput = port.readInput
    this.queryOperation = port.queryOperation
    this.queryControlOperation = port.queryControlOperation
    this.readModelSelection = port.readModelSelection
    this.commitEntries = port.commitEntries
    if (port.commitLog !== undefined) this.commitLog = port.commitLog
    this.history = port.history
    this.pending = port.pending
    if (port.directory !== undefined) this.directory = port.directory
    this.references = port.references
    this.releasedScopes = port.releasedScopes
  }
}

class DelegatedTransactionsImpl extends SessionDelegatedTransactionsService<unknown> {
  readonly bind: SessionDelegatedTransactions<unknown>['bind']
  constructor(ctx: Context, bind: SessionDelegatedTransactions<unknown>['bind']) {
    super(ctx)
    this.bind = bind
  }
}

function lateBoundSystemActions(ctx: Context): SystemActionAuthorization {
  return {
    check: input =>
      ctx.get(systemActionAuthorizationKey)?.check(input) ??
      Promise.resolve({
        kind: 'unavailable',
        diagnostic: 'systemActionAuthorization is not provided',
      }),
  }
}

class TenantDomainsImpl extends TenantDomainsService<unknown> {
  readonly enumerate: TenantDomains<unknown>['enumerate']
  constructor(ctx: Context, directory: TenantDomainAccess) {
    super(ctx)
    this.enumerate = createTenantEnumeration(lateBoundSystemActions(ctx), directory).enumerate
  }
}

class TenantDomainLookupImpl extends TenantDomainLookupService {
  readonly lookup: TenantDomainLookup['lookup']
  constructor(ctx: Context, lookup: TenantDomainLookup) {
    super(ctx)
    this.lookup = input => lookup.lookup(input)
  }
}

const VIEW_CATCH_UP_MS = 30_000

/** The view is caught up at each beat and right after a tenant-domain commit lands here from any process. */
function keepViewCaughtUp(
  ctx: Context,
  storage: SqlStorage,
  ...round: Parameters<typeof viewCatchUp>
): void {
  let running = false
  const catchUp = () => {
    if (running) return
    running = true
    void viewCatchUp(...round).finally(() => {
      running = false
    })
  }
  const timer = setInterval(catchUp, VIEW_CATCH_UP_MS)
  timer.unref?.()
  ctx.effect(() => () => clearInterval(timer), 'session-storage.view-catch-up')
  const noticed = catchUpOnNotices(storage, catchUp)
  ctx.effect(() => () => noticed.close(), 'session-storage.notice-catch-up')
}

const ungated = new WeakSet<object>()
async function viewGate(ctx: Context, tenant: string): Promise<boolean> {
  const gate = ctx.get(OUTBOUND_GATE_KEY, false) as StorageSyncService | undefined | null
  if (gate === undefined || gate === null) {
    if (!ungated.has(ctx.root)) {
      ungated.add(ctx.root)
      ctx.logger('session-storage').warn('session directory: no storage gate is assembled')
    }
    return true
  }
  return (await gate.sync({ tenant })).kind === 'synced'
}

async function unheld(
  directory: TenantDirectory,
  tenant: string,
): Promise<
  Exclude<Awaited<ReturnType<TenantDomainLookup['lookup']>>, { kind: 'ready' }> | undefined
> {
  const standing = await directory.standing(tenant)
  if (standing === 'held') return undefined
  return standing === 'absent'
    ? { kind: 'unregistered' }
    : { kind: 'unavailable', diagnostic: DIRECTORY_UNREAD }
}

class SlotDomainLookupImpl extends SlotDomainLookupService {
  readonly lookup: TenantDomainLookup['lookup']
  constructor(ctx: Context, directory: TenantDirectory, owners: OwnerDomainAccess, slot: string) {
    super(ctx)
    this.lookup = async input =>
      (await unheld(directory, input.tenant)) ?? owners.slot({ tenant: input.tenant, slot })
  }
}

class SessionDomainLookupImpl extends SessionDomainLookupService {
  readonly lookup: SessionDomainLookup['lookup']
  constructor(ctx: Context, directory: TenantDirectory, owners: OwnerDomainAccess) {
    super(ctx)
    this.lookup = async input =>
      (await unheld(directory, input.tenant)) ??
      owners.session({ tenant: input.tenant, session: input.session })
  }
}

class TenantDomainRegistrationImpl extends TenantDomainRegistrationService {
  readonly ensure: TenantDomainRegistrationService['ensure']
  constructor(ctx: Context, directory: TenantDirectory) {
    super(ctx)
    this.ensure = async input => {
      const registered = await directory.ensureRegistered(input.tenant)
      return registered.kind === 'ready' ? { kind: 'ready' } : registered
    }
  }
}

class HistoryLogImpl extends SessionHistoryLogService {
  readonly log: SessionHistoryLogService['log']
  constructor(ctx: Context, log: SessionHistoryLogService['log']) {
    super(ctx)
    this.log = log
  }
}

class SearchCursorsImpl extends SessionSearchCursorsService {
  readonly seal: SessionSearchCursorsService['seal']
  constructor(ctx: Context, seal: SessionSearchCursorsService['seal']) {
    super(ctx)
    this.seal = seal
  }
}

class ScopeOwnersImpl extends SessionScopeOwnersService {
  readonly lookup: SessionScopeOwnersService['lookup']
  constructor(ctx: Context, source: SessionScopeOwnersService['lookup']) {
    super(ctx)
    this.lookup = input => source(input)
  }
}

/** Everything one session storage holds while it runs: its storage, checks, domains and combination. */
function storageOptionsOf(
  ctx: Context,
  config: SessionStorageRowConfig,
  parts: Readonly<{
    storage: SqlStorage
    accessCheck: SessionAccessCheck<unknown>
    directory: ReturnType<typeof openTenantDirectory>
    owners: ReturnType<typeof createOwnerDomains>
    combination: Readonly<{ combinationVersion: string; manifestDigest: string }>
  }>,
): SessionStorageOptions<unknown> {
  const { storage, accessCheck, owners, directory, combination } = parts
  return {
    intakeLimits: config.intakeLimits,
    storage,
    domains: directory.access,
    ownerDomains: owners,
    onDisk: tenant => viewGate(ctx, tenant),
    accessCheck,
    cursorSigning: lateBoundCursorSigning(ctx),
    // Both are taken at each commit: while one is away, the intake that needs it is unavailable.
    sources: {
      lookup: (name, tenant) =>
        ctx.get(sessionInputSourcesKey)?.lookup(name, tenant) ?? { kind: 'absent' },
      official: name => ctx.get(sessionInputSourcesKey)?.official(name) ?? { kind: 'absent' },
    },
    derived: {
      admission: kind => ctx.get(sessionDerivedInputsKey)?.admission(kind) ?? null,
    },
    ...(config.tenantBudget ? { budget: tenantBudgetOf(ctx, config) } : {}),
    // Without the service the commit has no time; it is never the wall clock of this process.
    clock: {
      sample: () =>
        ctx.get(sessionClockKey)?.sample() ??
        Promise.resolve(
          fail<SessionFailure>({
            kind: 'unavailable',
            owner: OWNER,
            diagnostic: 'no sessionClock is mounted',
          }),
        ),
    },
    combination,
    protectedBasis: commit =>
      ctx.get(sessionPermissionBackendKey)?.basis(commit) ??
      Promise.resolve(
        fail<SessionFailure>({
          kind: 'unavailable',
          owner: 'harness.session-permission-write',
          diagnostic: 'no backend forms the basis of a Session permission write',
        }),
      ),
  }
}

class PrincipalBindingsImpl extends SessionPrincipalBindingsService {
  readonly read: SessionPrincipalBindingSource['read']
  constructor(ctx: Context, source: SessionPrincipalBindingSource) {
    super(ctx)
    this.read = input => source.read(input)
  }
}

function directoryReconcilerOf(
  ctx: Context,
  input: Readonly<{
    storage: SqlStorage
    directory: TenantDirectory
    sessionDomains: SessionDomainLookupImpl
    combinationVersion: string
    manifestDigest: string
  }>,
): DirectoryReconciler {
  return createDirectoryReconciler({
    storage: input.storage,
    domains: input.directory.lookup,
    sessions: { lookup: request => input.sessionDomains.lookup(request) },
    tenants: async () => {
      const snapshot = await input.directory.access.snapshot()
      return snapshot.kind === 'ready' ? snapshot.value.entries.map(entry => entry.tenant) : []
    },
    combination: {
      combinationVersion: input.combinationVersion,
      manifestDigest: input.manifestDigest,
    },
    warn: message => ctx.logger('session-storage').warn(message),
  })
}

function keepUnitGate(ctx: Context): void {
  const gate = gateOf(ctx.storage)
  if (gate !== undefined) ctx.provide(UNIT_GATE_KEY, gate)
}

async function body(ctx: Context, raw: unknown): Promise<RowHandle> {
  const config: SessionStorageRowConfig = sessionStorageRowConfigSchema.parse(raw)
  const storage: SqlStorage = ctx.storage
  const accessCheck: SessionAccessCheck<unknown> = ctx.sessionAccessCheck
  const manifest = compositeManifestDigest(storageCatalog())
  if (manifest.kind === 'invalid')
    throw new Error(`session storage composite is not registrable: ${manifest.diagnostic}`)
  const sessionManifest = compositeManifestDigest(storageCatalog(), SESSION_DOMAIN_PARTICIPANTS)
  if (sessionManifest.kind === 'invalid')
    throw new Error(
      `session storage session combination is not registrable: ${sessionManifest.diagnostic}`,
    )
  const combination = {
    combinationVersion: config.combinationVersion,
    manifestDigest: sessionManifest.digest,
  }
  const tenantCombination = {
    combinationVersion: config.combinationVersion,
    manifestDigest: manifest.digest,
  }
  let active = true
  const origin = (value: object | undefined): unknown =>
    value === undefined ? undefined : (Reflect.get(value, symbols.original) ?? value)
  const storageOrigin = origin(storage)
  const accessOrigin = origin(accessCheck)
  const isOpen = () =>
    active &&
    ctx.fiber.uid !== null &&
    origin(ctx.get(storageKey)) === storageOrigin &&
    origin(ctx.get(sessionAccessCheckKey)) === accessOrigin
  const directory = openTenantDirectory({
    store: await directoryStoreOf(ctx, config),
    register: registerWith(storage, tenantCombination, isOpen),
  })
  const owners = createOwnerDomains({
    storage,
    combinationVersion: config.combinationVersion,
    isOpen,
    standing: text => directory.standing(text),
  })
  ctx.effect(
    () => () => {
      active = false
      void directory.close(monotonicClock.now())
    },
    'session-storage.directory',
  )
  const existing = await directory.access.snapshot()
  if (existing.kind !== 'ready') throw new Error('session storage: directory is unavailable')
  for (const entry of existing.value.entries) {
    const registered = await directory.ensureRegistered(entry.tenant)
    if (registered.kind !== 'ready')
      throw new Error('session storage: current combination registration failed')
    const placed = await owners.slot({ tenant: entry.tenant, slot: config.slot })
    if (placed.kind !== 'ready') throw new Error('session storage: slot domain registration failed')
  }
  if (!isOpen()) throw new Error('session storage: stopped before publishing services')
  const unregister = registerSessionNotifier(storage, createSessionCommitNotifier(ctx))
  ctx.effect(() => unregister, 'session-storage.notices')
  const tenantManifest = compositeManifestDigest(storageCatalog(), TENANT_DOMAIN_PARTICIPANTS)
  if (tenantManifest.kind === 'invalid')
    throw new Error(
      `session storage tenant combination is not registrable: ${tenantManifest.diagnostic}`,
    )
  const behind = new Map<string, readonly [tenant: string, session: string]>()
  const projector = createDirectoryProjector({
    storage,
    domains: directory.lookup,
    combination: {
      combinationVersion: config.combinationVersion,
      manifestDigest: tenantManifest.digest,
    },
    warn: message => ctx.logger('session-storage').warn(message),
    onDisk: tenant => viewGate(ctx, tenant),
    dropped: (tenant, session) => behind.set(`${tenant}\u0000${session}`, [tenant, session]),
  })
  const unproject = registerSessionProjector(storage, projector.project)
  ctx.effect(() => unproject, 'session-storage.projection')
  const base = storageOptionsOf(ctx, config, {
    storage,
    accessCheck,
    directory,
    owners,
    combination,
  })
  const reconciling: { current: DirectoryReconciler | undefined } = { current: undefined }
  const port = emptyListWhenUnregistered(
    registeringOnCreate(
      createSessionStorage(base),
      directory,
      owners,
      config.slot,
      async input =>
        (await accessCheck.check(mutationAccessRequest(input.access, input.command))).kind ===
        'allowed',
      async (tenant, session) => {
        await projector.settled(tenant, session)
        return (await reconciling.current?.session(tenant, session)) ?? true
      },
    ),
    directory,
  )
  const swept = Promise.withResolvers<void>()
  new SessionTransactionsImpl(ctx, {
    ...port,
    pending: afterFirstSweep(swept.promise, port.pending),
  })
  new DelegatedTransactionsImpl(ctx, checked => delegatedView(base, directory, checked))
  new TenantDomainsImpl(ctx, directory.access)
  new TenantDomainLookupImpl(ctx, directory.lookup)
  new SlotDomainLookupImpl(ctx, directory, owners, config.slot)
  const sessionDomains = new SessionDomainLookupImpl(ctx, directory, owners)
  const reconciler = directoryReconcilerOf(ctx, {
    storage,
    directory,
    sessionDomains,
    combinationVersion: config.combinationVersion,
    manifestDigest: tenantManifest.digest,
  })
  reconciling.current = reconciler
  ctx.effect(() => () => reconciler.close(), 'session-storage.reconcile')
  keepViewCaughtUp(ctx, storage, projector, reconciler, behind)
  void reconciler.sweep().finally(swept.resolve)
  new TenantDomainRegistrationImpl(ctx, directory)
  const bindings = createSessionPrincipalBindings({
    storage,
    domains: directory.access,
    ownerDomains: owners,
  })
  new PrincipalBindingsImpl(ctx, bindings)
  const scopeOwners = createSessionScopeOwners({ storage, domains: directory.access })
  new ScopeOwnersImpl(ctx, input => scopeOwners.lookup(input))
  const searchLog = createSessionSearchLog({
    storage,
    domains: directory.access,
    sessions: sessionDomains,
  })
  // A search judges its index by the view of the tenant: what the projector still holds is written first.
  new HistoryLogImpl(ctx, { ...searchLog, settle: () => projector.flushHeld() })
  new SearchCursorsImpl(ctx, createSearchCursorSeal({ signing: lateBoundCursorSigning(ctx) }))
  return {
    stop: deadline => {
      active = false
      unregister()
      bindings.stop()
      scopeOwners.stop()
      return directory.close(deadline)
    },
  }
}

export const sessionStorageRow = defineRow({
  row: 'session-storage',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      sessionTransactionsKey,
      sessionDelegatedTransactionsKey,
      tenantDomainsKey,
      tenantDomainLookupKey,
      slotDomainLookupKey,
      sessionDomainLookupKey,
      tenantDomainRegistrationKey,
      sessionPrincipalBindingsKey,
      sessionScopeOwnersKey,
      sessionHistoryLogKey,
      sessionSearchCursorsKey,
    ],
    injects: [storageKey, sessionAccessCheckKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: sessionStorageRowConfigSchema,
  body: (ctx, raw) => {
    keepUnitGate(ctx)
    return body(ctx, raw)
  },
})
