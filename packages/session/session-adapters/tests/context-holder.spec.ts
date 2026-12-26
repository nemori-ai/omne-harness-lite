import { Context, Service } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  decodeScopeRef,
  type ContextBlockKey,
  type FinishReplayAction,
  type NeedBinding,
  type ReaderEligibilityRequest,
  type ReplayMaterial,
  type ScopeRef,
  type StatefulBlockDescriptor,
} from '@omne-harness/runtime-context-contract'
import {
  createMemoryRuntimeContext,
  createTestAuthorityPorts,
} from '@omne-harness/runtime-context-contract/testing'
import {
  RuntimeContextService,
  runtimeContextKey,
  runtimeContextReaderEligibilityKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { readerEligibilityConformance } from '@omne-harness/runtime-context-cordis-contract/testing'
import {
  CONTEXT_SCOPE_KINDS,
  contextScopeOf,
  type EntryId,
  type HistoryEntry,
  type HistoryPage,
  type SessionAccess,
  type SessionFaces,
  type SessionId,
  type SessionRevision,
} from '@omne-harness/session-contract'
import type { JsonValue } from '@omne-harness/json-text'
import {
  adoption,
  evidence,
  memoryAccess,
  memoryOtherAccess,
} from '@omne-harness/session-contract/testing'
import { SessionService } from '@omne-harness/session-cordis-contract/cordis'
import {
  createSessionContextHolder,
  type SessionContextTranslation,
} from '../src/cordis/context-holder.ts'
import type { RecordedCommit } from '../src/cordis/context-holder.ts'
import { createSessionRuntimeContextTrust } from '../src/runtime-context-trust.ts'
import { TOLD_BATCHES } from './fixtures/told-batches.ts'

const A = memoryAccess<unknown>('unused')
const B = memoryOtherAccess<unknown>('unused', 'session-b')

function textOf(tenant: TenantId): string {
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) throw new Error('fixture: tenant')
  return encoded.value
}
const coordinatorOf = (tenant: TenantId, session: SessionId) =>
  `coordinator:${textOf(tenant)}:${session}`

function scopeRef(ref: string): ScopeRef {
  const decoded = decodeScopeRef({ ref })
  if ('failure' in decoded) throw new Error('fixture: scope')
  return decoded.ok
}
const createdScope = (access: SessionAccess<unknown>) =>
  scopeRef(contextScopeOf({ tenant: access.tenant, session: access.session, generation: '1' }))
const scopeA = createdScope(A)
const scopeB = createdScope(B)

function tree(value: unknown): JsonValue {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'number') return { kind: 'number', lexeme: String(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(tree) }
  return {
    kind: 'object',
    entries: Object.entries(value as Record<string, unknown>).map(([key, item]) => ({
      key,
      value: tree(item),
    })),
  }
}

const numberShape = {
  '~standard': {
    version: 1 as const,
    vendor: 'context-holder-spec',
    validate: (value: unknown) =>
      typeof value === 'number' ? { value } : { issues: [{ message: 'Expected number' }] },
  },
}

const NOTES: ContextBlockKey = 'test.notes'
const DRAFT: ContextBlockKey = 'test.draft'
const SCRATCH: ContextBlockKey = 'test.scratch'

function stateful(
  key: ContextBlockKey,
  persistence: 'checkpointed' | 'untracked',
): StatefulBlockDescriptor<ContextBlockKey, unknown, unknown> {
  return {
    kind: 'stateful',
    key,
    schema: numberShape,
    required: false,
    consumers: ['model'],
    disclosure: 'plain',
    carriesPrevious: true,
    volatility: 'stable',
    writers: ['tool'],
    singleWriterPerStep: true,
    persistence,
    reduce: (previous, update) => Number(previous ?? 0) + Number(update),
    updateSchema: numberShape,
  }
}
function modelNeed(key: ContextBlockKey): NeedBinding {
  return {
    key,
    need: {
      name: key,
      shape: numberShape,
      consumer: 'model',
      purpose: 'test',
      necessity: 'optional',
    },
  }
}
function toolNeed(key: ContextBlockKey): NeedBinding {
  return {
    key,
    need: {
      name: `tool:${key}`,
      shape: numberShape,
      consumer: 'tool',
      purpose: 'test',
      necessity: 'optional',
    },
    translate: value => value,
    integrator: 'model',
  }
}

type Target = Readonly<{ scope: ScopeRef; tenant: TenantId }>
const atA: Target = { scope: scopeA, tenant: A.tenant }
const atB: Target = { scope: scopeB, tenant: B.tenant }

function add(
  at: Target,
  commit: string,
  key: ContextBlockKey,
  basedOn: number,
  persistence: 'checkpointed' | 'untracked',
  bindings: readonly NeedBinding[] = [modelNeed(key)],
): RecordedCommit {
  return {
    kind: 'registration',
    commit: { commit },
    change: {
      kind: 'add',
      scope: at.scope,
      tenant: at.tenant,
      key,
      basedOn,
      creating: true,
      bindings,
      parameters: undefined,
      required: false,
      declaration: stateful(key, persistence),
    },
  }
}
function remove(at: Target, commit: string, key: ContextBlockKey, basedOn: number): RecordedCommit {
  return {
    kind: 'registration',
    commit: { commit },
    change: { kind: 'remove', scope: at.scope, tenant: at.tenant, key, basedOn, creating: false },
  }
}
function step(at: Target, commit: string, key: ContextBlockKey, value: number): RecordedCommit {
  return {
    kind: 'step',
    commit: { commit },
    tenant: at.tenant,
    executionEnded: false,
    stepCommit: {
      scope: at.scope,
      step: { step: `${commit}-step` },
      committed: [
        {
          key,
          value,
          updates: [{ origin: { origin: `${commit}-origin` }, key, update: value, writer: 'tool' }],
        },
      ],
      pending: [],
    },
  }
}
/** The step that adds one to the notes seedA leaves at 3. */
function nextNote(at: number): RecordedCommit {
  const { stepCommit, ...rest } = step(atA, `s${at}`, NOTES, 1) as Extract<
    RecordedCommit,
    { kind: 'step' }
  >
  const committed = stepCommit.committed.map(block => ({ ...block, value: at }))
  return { ...rest, stepCommit: { ...stepCommit, committed } }
}
function end(at: Target, commit: string): RecordedCommit {
  return { kind: 'scope', commit: { commit }, scope: at.scope, tenant: at.tenant, scopeEnded: true }
}

const REGISTRATION = 'session.context-registration-changed'
const STEP = 'session.recovery-input-adopted'
const ARCHIVED = 'session.archived'
const UNARCHIVED = 'session.unarchived'

type Call = Readonly<{ method: string; input: unknown; principal?: unknown }>
type SessionCall = Readonly<{ plugin: string; caller: unknown; method: string; input: unknown }>
const REPLAY = 'session-ad03-replay'
const FACTS = 'session-ad03-facts'
const FACTS_HISTORY = 'session-ad03-facts-history'
const HOLDER = 'session-ad03'
type Scripted =
  | RecordedCommit
  | null
  | ((session: Readonly<{ tenant: TenantId }>) => RecordedCommit | null)

const sessionKey = (access: { tenant: TenantId; session: SessionId }) =>
  JSON.stringify([textOf(access.tenant), access.session])

type Assembly = {
  mount?: readonly ('rc' | 'session')[]
  parentScope?: (tenant: TenantId) => ScopeRef | undefined
}

async function assembled(options: Assembly = {}) {
  const ctx = new Context()
  const logged: { name: string; type: string }[] = []
  ctx.logger.exporter({
    export: message => logged.push({ name: message.name, type: message.type }),
  })
  const faults = {
    outOfOrder: 0,
    apply: 0,
    finish: 0,
    history: false,
    principal: false,
    incomplete: false,
    scopes: false,
  }
  const applied: {
    session: SessionId
    scope: ScopeRef
    keys: readonly string[]
    ended: boolean
  }[] = []
  const rcCalls: Call[] = []
  const sessionCalls: SessionCall[] = []
  const callsOf = (plugin: string) => sessionCalls.filter(call => call.plugin === plugin)
  const principalsAsked: unknown[] = []

  const logs = new Map<string, HistoryEntry[]>()
  const inputs = new Map<string, Scripted>()
  let serial = 0
  function append(
    access: SessionAccess<unknown>,
    kind: string,
    input?: Scripted,
    payload: JsonValue = { kind: 'null' },
  ) {
    serial++
    const entry: HistoryEntry = {
      id: `entry-${serial}` as EntryId,
      revision: String(serial) as SessionRevision,
      kind,
      schema: adoption('test-entry'),
      payload,
      origin: { owner: 'session', via: null, source: evidence(`entry-${serial}`) },
    }
    const key = sessionKey(access)
    logs.set(key, [...(logs.get(key) ?? []), entry])
    if (input !== undefined) inputs.set(entry.id, input)
    return entry
  }

  const translation: SessionContextTranslation = {
    kinds: [REGISTRATION, STEP, ARCHIVED],
    commitOf: (entry, session) => {
      const input = inputs.get(entry.id)
      if (input === undefined) return fail('no commit input scripted for this entry')
      return succeed(typeof input === 'function' ? input(session) : input)
    },
  }

  const holder = createSessionContextHolder<unknown>({
    coordinator: async input => {
      principalsAsked.push(input)
      if (faults.principal) return fail({ kind: 'unavailable', owner: 'test', diagnostic: 'down' })
      return succeed(coordinatorOf(input.tenant, input.session))
    },
    translation,
    registrationApplied: async event => {
      applied.push(event)
    },
    ...(options.parentScope === undefined ? {} : { parentScope: options.parentScope }),
  })
  const ports = createTestAuthorityPorts<unknown>()
  ports.bind(scopeA, A.tenant)
  ports.bind(scopeB, B.tenant)
  const trust = createSessionRuntimeContextTrust<unknown>({
    authority: ports.authority,
    bindings: ports.bindings,
    current: { capture: () => ({ current: () => true }) },
    replayFacts: holder.replayFacts,
  })

  class RuntimeContext extends RuntimeContextService<unknown> {
    readonly memory = createMemoryRuntimeContext<unknown>(trust)
    constructor(scope: Context) {
      super(scope)
      scope.effect(() => () => void this.memory.close())
    }
    private record(method: string, principal: unknown, input: unknown) {
      rcCalls.push({ method, principal, input })
    }
    readonly registerProducer: RuntimeContextService<unknown>['registerProducer'] = (...args) =>
      this.memory.registerProducer(...args)
    readonly prepareRegistration: RuntimeContextService<unknown>['prepareRegistration'] = (
      principal,
      change,
    ) => this.memory.prepareRegistration(principal, change)
    readonly issueEligibility: RuntimeContextService<unknown>['issueEligibility'] = (
      principal,
      material,
    ) => {
      this.record('issueEligibility', principal, material)
      return this.memory.issueEligibility(principal, material)
    }
    readonly revokeEligibility: RuntimeContextService<unknown>['revokeEligibility'] = (
      principal,
      id,
    ) => this.memory.revokeEligibility(principal, id)
    readonly applyCommit: RuntimeContextService<unknown>['applyCommit'] = async (
      principal,
      input,
    ) => {
      this.record('applyCommit', principal, input)
      if (faults.apply > 0) {
        faults.apply--
        return { kind: 'unavailable', cause: 'replay' }
      }
      if (faults.outOfOrder > 0) {
        faults.outOfOrder--
        return { kind: 'invalid', reason: 'out-of-order', current: 0 }
      }
      return this.memory.applyCommit(principal, input)
    }
    readonly beginReplay: RuntimeContextService<unknown>['beginReplay'] = (principal, input) => {
      this.record('beginReplay', principal, input)
      return this.memory.beginReplay(principal, input)
    }
    readonly finishReplay: RuntimeContextService<unknown>['finishReplay'] = (principal, input) => {
      this.record('finishReplay', principal, input)
      if (faults.finish > 0) {
        faults.finish--
        return Promise.resolve({ kind: 'unavailable', cause: 'replay' } as const)
      }
      return this.memory.finishReplay(principal, input)
    }
    readonly letGo: RuntimeContextService<unknown>['letGo'] = (principal, input) => {
      this.record('letGo', principal, input)
      return this.memory.letGo(principal, input)
    }
    readonly bind: RuntimeContextService<unknown>['bind'] = id => this.memory.bind(id)
  }

  const owns = (access: SessionAccess<unknown>) =>
    access.principal === coordinatorOf(access.tenant, access.session)
  function page(key: string, kinds: readonly string[], offset: number): HistoryPage {
    const all = (logs.get(key) ?? []).filter(entry => kinds.includes(entry.kind))
    const entries = all.slice(offset, offset + 2)
    const more = offset + 2 < all.length
    return {
      source: key,
      interpreter: adoption('test-interpreter'),
      upper: String(serial) as SessionRevision,
      entries,
      scannedThrough: String(offset + entries.length),
      next: more ? JSON.stringify([key, kinds, offset + 2]) : null,
      exhausted: !more && !faults.incomplete,
      annotations: [],
    }
  }
  const historyFaceFor = (caller: unknown, plugin: string): SessionFaces<unknown>['history'] => {
    const reader = (caller as { caller?: unknown }).caller === 'reader'
    const calls = {
      push: (call: Omit<SessionCall, 'plugin'>) => sessionCalls.push({ plugin, ...call }),
    }
    return {
      readForkPoint: async () => succeed({ kind: 'none' }),
      begin: async input => {
        calls.push({ method: 'begin', input, caller })
        if (!reader || !owns(input)) return fail({ kind: 'denied', action: 'history.begin' })
        const scoping = input.kinds.every(kind =>
          (CONTEXT_SCOPE_KINDS as readonly string[]).includes(kind),
        )
        if (faults.history || (faults.scopes && scoping))
          return fail({ kind: 'unavailable', owner: 'session', diagnostic: 'history down' })
        return succeed(page(sessionKey(input), input.kinds, 0))
      },
      next: async input => {
        calls.push({ method: 'next', input, caller })
        if (!reader || !owns(input)) return fail({ kind: 'denied', action: 'history.next' })
        const [key, kinds, offset] = JSON.parse(input.cursor) as [string, string[], number]
        if (key !== sessionKey(input)) return fail({ kind: 'denied', action: 'history.next' })
        return succeed(page(key, kinds, offset))
      },
      since: async input => {
        calls.push({ method: 'since', input, caller })
        if (!reader || !owns(input)) return fail({ kind: 'denied', action: 'history.since' })
        if (faults.history)
          return fail({ kind: 'unavailable', owner: 'session', diagnostic: 'history down' })
        const key = sessionKey(input)
        const log = logs.get(key) ?? []
        const at = log.findIndex(entry => entry.id === input.after)
        if (at < 0) return fail({ kind: 'invalid', field: 'after', reason: 'no such entry' })
        const before = log.slice(0, at + 1).filter(entry => input.kinds.includes(entry.kind))
        return succeed(page(key, input.kinds, before.length))
      },
      readEntry: async () =>
        fail({ kind: 'unavailable', owner: 'session', diagnostic: 'not used' }),
      readCompactionContext: async () =>
        fail({ kind: 'unavailable', owner: 'session', diagnostic: 'not used' }),
      readModelView: async () =>
        fail({ kind: 'unavailable', owner: 'session', diagnostic: 'not used' }),
    }
  }
  const generations = new Map<string, ScopeRef[]>()
  const generationsOf = (access: SessionAccess<unknown>) =>
    generations.get(sessionKey(access)) ?? [createdScope(access)]
  const binding = (access: SessionAccess<unknown>, scope: ScopeRef, ended: unknown) => {
    const generation = generationsOf(access).findIndex(item => item.ref === scope.ref) + 1
    if (generation === 0) throw new Error('fixture: a scope the session did not mint')
    return { generation: String(generation), scope: scope.ref, operation: 'op-mint', ended }
  }
  const mint = (access: SessionAccess<unknown>): ScopeRef => {
    const next = scopeRef(
      contextScopeOf({
        tenant: access.tenant,
        session: access.session,
        generation: String(generationsOf(access).length + 1),
      }),
    )
    generations.set(sessionKey(access), [...generationsOf(access), next])
    append(access, UNARCHIVED, null, tree({ scope: binding(access, next, null) }))
    return next
  }
  const endScope = (access: SessionAccess<unknown>, scope: ScopeRef, input: Scripted = null) =>
    append(
      access,
      ARCHIVED,
      input,
      tree({
        operation: 'op-archive',
        scope: binding(access, scope, evidence('archived')),
        tasks: [],
      }),
    )
  const workFaceFor = (caller: unknown, plugin: string): SessionFaces<unknown>['work'] =>
    ({
      readWork: async (input: SessionAccess<unknown>) => {
        sessionCalls.push({ plugin, caller, method: 'readWork', input })
        return fail({ kind: 'unavailable', owner: 'session', diagnostic: 'no snapshot served' })
      },
    }) as unknown as SessionFaces<unknown>['work']
  class Session extends SessionService<unknown> {
    get history(): SessionFaces<unknown>['history'] {
      return historyFaceFor(this[Service.resolveConfig](), this.ctx.fiber.name)
    }
    get work(): SessionFaces<unknown>['work'] {
      return workFaceFor(this[Service.resolveConfig](), this.ctx.fiber.name)
    }
    readonly management = {} as SessionFaces<unknown>['management']
    readonly reconciliation = {} as SessionFaces<unknown>['reconciliation']
  }

  const services = { rc: RuntimeContext, session: Session } as const
  const fibers = new Map<string, Awaited<ReturnType<Context['plugin']>>>()
  for (const name of options.mount ?? (['rc', 'session'] as const))
    fibers.set(name, await mount(ctx, services[name]))
  const factsFiber = await mount(ctx, holder.facts)
  const replayFiber = await mount(ctx, holder.replay)
  const holderFiber = await mount(ctx, holder.holder)

  const committed = (access: SessionAccess<unknown>, kinds: readonly string[]) =>
    ctx.parallel(
      'session-cordis-contract/committed',
      access.tenant,
      access.session,
      String(serial) as SessionRevision,
      evidence(`batch-${serial}`),
      kinds,
    )
  const handoff = () => ctx.get(runtimeContextReaderEligibilityKey)

  return {
    ctx,
    holder,
    trust,
    ports,
    faults,
    services,
    fibers,
    factsFiber,
    replayFiber,
    holderFiber,
    rcCalls,
    applied,
    sessionCalls,
    get replayCalls() {
      return callsOf(REPLAY)
    },
    get factsCalls() {
      return callsOf(FACTS)
    },
    get factsHistoryCalls() {
      return callsOf(FACTS_HISTORY)
    },
    get holderCalls() {
      return callsOf(HOLDER)
    },
    principalsAsked,
    append,
    mint,
    endScope,
    committed,
    handoff,
    methods: () => rcCalls.map(call => call.method),
    errors: () =>
      logged.filter(
        entry => entry.type === 'error' && entry.name === 'session-adapters/context-holder',
      ),
  }
}

const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
})
async function mount(ctx: Context, plugin: Parameters<Context['plugin']>[0]) {
  const fiber = await ctx.plugin(plugin)
  disposers.push(() => fiber.dispose())
  return fiber
}

function scopeReadsOf(calls: readonly SessionCall[]): number {
  return calls.filter(
    call =>
      call.method === 'begin' &&
      JSON.stringify((call.input as { kinds?: unknown }).kinds) === JSON.stringify([ARCHIVED]),
  ).length
}

function seedA(f: Awaited<ReturnType<typeof assembled>>) {
  f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
  f.append(A, REGISTRATION, add(atA, 'r2', SCRATCH, 1, 'untracked'))
  f.append(A, REGISTRATION, add(atA, 'r3', DRAFT, 2, 'checkpointed'))
  f.append(A, STEP, step(atA, 's1', NOTES, 1))
  f.append(A, STEP, step(atA, 's2', SCRATCH, 5))
  f.append(A, STEP, step(atA, 's3', NOTES, 3))
}

const modelRequest: ReaderEligibilityRequest<unknown> = {
  principal: 'reader:a',
  tenant: A.tenant,
  scope: scopeA,
  consumer: 'model',
}

function lastInput<T>(f: Awaited<ReturnType<typeof assembled>>, method: string): T {
  const calls = f.rcCalls.filter(call => call.method === method)
  const last = calls.at(-1)
  if (last === undefined) throw new Error(`no ${method} call`)
  return last.input as T
}

describe('a scope another process kept writing to is read again before it is trusted (#2511)', () => {
  // The process replayed the scope when the session began; every later commit was another process's, so no notice of
  // them reached it. The checkpointed blocks those commits stepped are not in what it holds until it reads again.
  async function replayedThenWrittenElsewhere() {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
    await f.committed(A, [REGISTRATION])
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'ready' })
    f.append(A, 'message.user')
    f.append(A, STEP, step(atA, 's-elsewhere', NOTES, 7))
    f.append(A, 'run.terminal')
    return f
  }
  const appliedCommits = (f: Awaited<ReturnType<typeof assembled>>) =>
    f.rcCalls
      .filter(call => call.method === 'applyCommit')
      .map(call => (call.input as { commit: { commit: string } }).commit.commit)

  it('a notice that skips revisions reads the history again, though its own kinds would not', async () => {
    const f = await replayedThenWrittenElsewhere()
    f.append(A, 'message.user')
    await f.committed(A, ['message.user'])
    expect(appliedCommits(f)).toContain('s-elsewhere')
    await f.ctx.fiber.dispose()
  })

  it('a step that begins on a later revision than the holder followed reads the history again', async () => {
    const f = await replayedThenWrittenElsewhere()
    const at = String(4) as SessionRevision
    expect(await f.holder.recoverSession({ ...A, scope: scopeA, at })).toEqual({ kind: 'ready' })
    expect(appliedCommits(f)).toContain('s-elsewhere')
    await f.ctx.fiber.dispose()
  })

  it('a notice right after the last one it followed, of no context kind, reads nothing', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
    await f.committed(A, [REGISTRATION])
    const reads = f.sessionCalls.length
    f.append(A, 'message.user')
    await f.committed(A, ['message.user'])
    expect(f.sessionCalls).toHaveLength(reads)
    await f.ctx.fiber.dispose()
  })
})

describe('a scope seen for the first time is recovered with the complete material (1a)', () => {
  it('recovers a known Session on cold start without a committed notice, rejects a foreign scope and stops on disposal', async () => {
    const f = await assembled()
    seedA(f)
    expect(await f.holder.recoverSession({ ...A, scope: scopeB })).toEqual({ kind: 'unavailable' })
    expect(f.methods()).toEqual([])
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'ready' })
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
    expect(f.applied).toHaveLength(1)
    await f.replayFiber.dispose()
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'unavailable' })
    await f.ctx.fiber.dispose()
  })

  it('a scope it already replayed and follows is ready again without a read of the history', async () => {
    const f = await assembled()
    seedA(f)
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'ready' })
    const reads = f.sessionCalls.length
    f.faults.history = true
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'ready' })
    expect(f.sessionCalls).toHaveLength(reads)
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
    await f.ctx.fiber.dispose()
  })

  it('reads the history again for a scope it follows when another session asks, and for one that ended', async () => {
    const f = await assembled()
    seedA(f)
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'ready' })
    const reads = f.sessionCalls.length
    expect(await f.holder.recoverSession({ ...B, scope: scopeA })).toEqual({ kind: 'unavailable' })
    expect(f.sessionCalls.length).toBeGreaterThan(reads)
    f.endScope(A, scopeA, end(atA, 'end-1'))
    await f.committed(A, [REGISTRATION, ARCHIVED])
    const afterEnd = f.sessionCalls.length
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'absent' })
    expect(f.sessionCalls.length).toBeGreaterThan(afterEnd)
    await f.ctx.fiber.dispose()
  })

  it('cold recovery cannot turn unavailable history or a failed replay into ready', async () => {
    const f = await assembled()
    seedA(f)
    f.faults.history = true
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'unavailable' })
    f.faults.history = false
    f.faults.finish = 1
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'unavailable' })
    expect(f.applied).toHaveLength(0)
    expect(await f.holder.recoverSession({ ...A, scope: scopeA })).toEqual({ kind: 'ready' })
    await f.ctx.fiber.dispose()
  })

  it('reads the records as reader, begins at the last commit and finishes with registrations, step-committed checkpointed blocks and no end', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])

    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
    expect(f.applied).toHaveLength(1)
    expect(f.applied[0]).toMatchObject({ session: A.session, scope: scopeA, ended: false })
    expect(lastInput(f, 'beginReplay')).toEqual({
      scope: scopeA,
      tenant: A.tenant,
      through: { commit: 's3' },
      supersedes: null,
    })
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    expect(material.registrations.map(item => item.commit.commit)).toEqual(['r1', 'r2', 'r3'])
    expect(material.checkpoints).toEqual([
      {
        commit: { commit: 's3' },
        step: { step: 's3-step' },
        blocks: [{ key: NOTES, value: 3, updates: [] }],
      },
    ])
    expect(material.end).toBeNull()
    const principal = coordinatorOf(A.tenant, A.session)
    expect(f.rcCalls.every(call => call.principal === principal)).toBe(true)
    const classOf = (call: SessionCall) => (call.caller as { caller?: unknown }).caller
    expect(f.replayCalls.length).toBeGreaterThan(0)
    expect(f.replayCalls.every(call => classOf(call) === 'reader')).toBe(true)
    expect(f.replayCalls.map(call => call.method)).toContain('next')
    expect(f.factsHistoryCalls.length).toBeGreaterThan(0)
    expect(f.factsHistoryCalls.every(call => classOf(call) === 'reader')).toBe(true)
    expect(f.factsCalls).toEqual([])
    expect(f.sessionCalls.filter(call => call.method === 'readWork')).toEqual([])
    for (const plugin of new Set(f.sessionCalls.map(call => call.plugin)))
      expect(new Set(f.sessionCalls.filter(call => call.plugin === plugin).map(classOf)).size).toBe(
        1,
      )
  })

  it('finishes ready through the Runtime Context trust: the facts the replay asks name exactly the step-committed checkpointed blocks', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: 's3' })).toEqual({
      kind: 'known',
      keys: [NOTES],
    })
    const answer = await f.handoff()!.current(modelRequest)
    expect(answer.kind).toBe('current')
  })

  it('groups each block under the commit and step of its own latest step commit', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
    f.append(A, REGISTRATION, add(atA, 'r2', DRAFT, 1, 'checkpointed'))
    f.append(A, STEP, step(atA, 's1', NOTES, 1))
    f.append(A, STEP, step(atA, 's2', DRAFT, 2))
    await f.committed(A, [REGISTRATION, STEP])
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    expect(material.checkpoints).toEqual([
      {
        commit: { commit: 's1' },
        step: { step: 's1-step' },
        blocks: [{ key: NOTES, value: 1, updates: [] }],
      },
      {
        commit: { commit: 's2' },
        step: { step: 's2-step' },
        blocks: [{ key: DRAFT, value: 2, updates: [] }],
      },
    ])
  })

  it('carries the confirmed end and does not apply records of another scope', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
    f.endScope(A, scopeA, end(atA, 'end-1'))
    await f.committed(A, [REGISTRATION, ARCHIVED])
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    expect(material.end).toEqual({ commit: { commit: 'end-1' } })
    expect(await f.handoff()!.current(modelRequest)).toEqual({ kind: 'absent' })
  })

  it('a removed block leaves the material even when it had a step commit', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
    f.append(A, STEP, step(atA, 's1', NOTES, 1))
    f.append(A, REGISTRATION, remove(atA, 'r2', NOTES, 1))
    await f.committed(A, [REGISTRATION, STEP])
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    expect(material.registrations.map(item => item.change.kind)).toEqual(['add', 'remove'])
    expect(material.checkpoints).toEqual([])
  })
  it('a step commit from before a removal does not count for the block added again', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
    f.append(A, STEP, step(atA, 's1', NOTES, 1))
    f.append(A, REGISTRATION, remove(atA, 'r2', NOTES, 1))
    f.append(A, REGISTRATION, add(atA, 'r3', NOTES, 2, 'checkpointed'))
    await f.committed(A, [REGISTRATION, STEP])
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    expect(material.checkpoints).toEqual([])
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: 'r3' })).toEqual({
      kind: 'known',
      keys: [],
    })
  })

  it('a recovery that did not complete is tried again, superseding its own replay, before the next eligibility', async () => {
    const f = await assembled()
    seedA(f)
    f.faults.finish = 1
    await f.committed(A, [REGISTRATION, STEP])
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
    const answer = await f.handoff()!.current(modelRequest)
    expect(answer.kind).toBe('current')
    expect(f.methods()).toEqual([
      'beginReplay',
      'finishReplay',
      'beginReplay',
      'finishReplay',
      'issueEligibility',
    ])
    const begins = f.rcCalls.filter(call => call.method === 'beginReplay')
    expect((begins[1]!.input as { supersedes: unknown }).supersedes).not.toBeNull()
  })
})

describe('a session this process lets go of', () => {
  const ask = (f: Awaited<ReturnType<typeof assembled>>) => f.handoff()!.current(modelRequest)

  it('leaves nothing here or in Runtime Context, and is recovered from its log at the next ask', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const before = await ask(f)
    if (before.kind !== 'current') throw new Error(before.kind)
    await f.ctx.parallel('session-cordis-contract/let-go', A.tenant, A.session)
    expect(f.methods().filter(method => method === 'letGo')).toEqual(['letGo'])
    expect(await f.ctx[runtimeContextKey].bind(before.eligibility)).toEqual({
      kind: 'refused',
      reason: 'unauthorized',
    })
    const after = await ask(f)
    if (after.kind !== 'current') throw new Error(after.kind)
    expect(after.eligibility).not.toEqual(before.eligibility)
    expect(f.methods().filter(method => method === 'beginReplay')).toHaveLength(2)
    expect(lastInput<{ supersedes: unknown }>(f, 'beginReplay').supersedes).toBeNull()
    expect((await f.ctx[runtimeContextKey].bind(after.eligibility)).kind).toBe('bound')
    await f.ctx.fiber.dispose()
  })

  it('its records are read from the start again, not from where the reading stood', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    await f.ctx.parallel('session-cordis-contract/let-go', A.tenant, A.session)
    const [replays, facts] = [f.replayCalls.length, f.factsHistoryCalls.length]
    f.append(A, STEP, nextNote(4))
    await f.committed(A, [STEP])
    expect(f.replayCalls[replays]?.method).toBe('begin')
    expect(f.factsHistoryCalls[facts]?.method).toBe('begin')
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: 's4' })).toMatchObject({
      kind: 'known',
    })
  })

  it('takes no other session with it', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const before = await ask(f)
    await f.ctx.parallel('session-cordis-contract/let-go', B.tenant, B.session)
    expect(f.methods()).not.toContain('letGo')
    expect(await ask(f)).toEqual(before)
    await f.ctx.fiber.dispose()
  })
})

describe('a Session scope hangs under the scope its tenant has above it', () => {
  const scopesOf = (f: Awaited<ReturnType<typeof assembled>>, method: string) =>
    f.rcCalls
      .filter(call => call.method === method)
      .map(call => (call.input as { scope: ScopeRef }).scope)

  it('recovers and issues with the parent the assembly names for the tenant', async () => {
    const parents = new Map([[textOf(A.tenant), scopeRef('tenant-scope:a')]])
    const f = await assembled({ parentScope: tenant => parents.get(textOf(tenant)) })
    seedA(f)
    f.append(B, REGISTRATION, add(atB, 'b1', NOTES, 0, 'checkpointed'))
    await f.committed(A, [REGISTRATION, STEP])
    expect(await f.handoff()!.current(modelRequest)).toMatchObject({ kind: 'current' })
    const under = { ref: scopeA.ref, parent: { ref: 'tenant-scope:a' } }
    expect(scopesOf(f, 'beginReplay')).toEqual([under])
    expect(scopesOf(f, 'issueEligibility')).toEqual([under])
    expect(await f.holder.recoverSession({ ...B, scope: scopeB })).toEqual({ kind: 'ready' })
    expect(scopesOf(f, 'beginReplay')[1]).toEqual({ ref: scopeB.ref })
    await f.ctx.fiber.dispose()
  })

  it('keeps a Session scope without a parent when the assembly names none', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    expect(await f.handoff()!.current(modelRequest)).toMatchObject({ kind: 'current' })
    expect(scopesOf(f, 'beginReplay')).toEqual([{ ref: scopeA.ref }])
    expect(scopesOf(f, 'issueEligibility')).toEqual([{ ref: scopeA.ref }])
    await f.ctx.fiber.dispose()
  })
})

describe('the replay sub-plugin is the only caller of applyCommit', () => {
  it('applies a later registration by its original commit and full input, once', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const later = add(atA, 'r4', 'test.later', 3, 'checkpointed')
    f.append(A, REGISTRATION, later)
    await f.committed(A, [REGISTRATION])
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay', 'applyCommit'])
    expect(lastInput(f, 'applyCommit')).toEqual({ ...later, after: { commit: 's3' } })
    await f.committed(A, [REGISTRATION])
    expect(f.methods().filter(method => method === 'applyCommit')).toHaveLength(1)
  })

  it('chains each later record after the record before it, a step after a registration too', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const later = add(atA, 'r4', 'test.later', 3, 'checkpointed')
    const next = step(atA, 's4', NOTES, 4)
    f.append(A, REGISTRATION, later)
    f.append(A, STEP, next)
    await f.committed(A, [REGISTRATION, STEP])
    const applied = f.rcCalls.filter(call => call.method === 'applyCommit').map(call => call.input)
    expect(applied).toEqual([
      { ...later, after: { commit: 's3' } },
      { ...next, after: { commit: 'r4' } },
    ])
  })

  it('reads after the last record only, as many times at the fortieth step as at the third', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const asked: string[][] = []
    for (let at = 4; at <= 40; at += 1) {
      const before = f.sessionCalls.length
      f.append(A, STEP, nextNote(at))
      await f.committed(A, [STEP])
      await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: `s${at}` })
      asked.push(f.sessionCalls.slice(before).map(call => call.method))
    }
    expect(asked[0]).toEqual(['since', 'since', 'since'])
    expect(new Set(asked.map(String)).size).toBe(1)
    expect(f.methods().filter(method => method === 'applyCommit')).toHaveLength(37)
    expect(f.methods().filter(method => method === 'beginReplay')).toHaveLength(1)
  })

  it('a record Runtime Context did not take is applied at the next sync, in order and once', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    f.faults.apply = 1
    f.append(A, STEP, nextNote(4))
    await f.committed(A, [STEP])
    f.append(A, STEP, nextNote(5))
    await f.committed(A, [STEP])
    f.append(A, STEP, nextNote(6))
    await f.committed(A, [STEP])
    const commits = f.rcCalls
      .filter(call => call.method === 'applyCommit')
      .map(call => (call.input as { commit: { commit: string } }).commit.commit)
    expect(commits).toEqual(['s4', 's4', 's5', 's6'])
  })

  it('the batches every committer now tells do no work: no record read, a seen session not indexed again', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, ['message.user', 'intake.routed'])
    expect(scopeReadsOf(f.factsHistoryCalls)).toBe(1)
    const reads = f.factsHistoryCalls.length
    for (const kinds of TOLD_BATCHES) await f.committed(A, kinds)
    expect(f.methods()).toEqual([])
    expect(f.replayCalls).toEqual([])
    expect(f.factsHistoryCalls).toHaveLength(reads)
  })

  it('ignores a notice whose kinds hold no context record', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, ['run.terminal'])
    expect(f.methods()).toEqual([])
    expect(f.replayCalls).toEqual([])
  })

  it('the handoff path recovers and issues but never applies a commit', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    await f.handoff()!.current(modelRequest)
    await f.handoff()!.current({ ...modelRequest, consumer: 'tool' })
    expect(f.methods().filter(method => method === 'applyCommit')).toEqual([])
  })

  it('out-of-order starts a recovery session that supersedes the current one, and does not apply the covered commit again', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const first = f.rcCalls.length
    const later = add(atA, 'r4', 'test.later', 3, 'checkpointed')
    f.append(A, REGISTRATION, later)
    f.faults.outOfOrder = 1
    await f.committed(A, [REGISTRATION])

    expect(f.methods().slice(first)).toEqual(['applyCommit', 'beginReplay', 'finishReplay'])
    const begun = lastInput<{ supersedes: unknown; through: unknown }>(f, 'beginReplay')
    expect(begun.through).toEqual({ commit: 'r4' })
    expect(begun.supersedes).not.toBeNull()
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    expect(material.registrations.map(item => item.commit.commit)).toEqual(['r1', 'r2', 'r3', 'r4'])
    await f.committed(A, [REGISTRATION])
    expect(f.methods().slice(first)).toEqual(['applyCommit', 'beginReplay', 'finishReplay'])
  })

  it('a translation defect is reported and nothing is applied or recovered', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed'))
    f.append(A, REGISTRATION)
    await f.committed(A, [REGISTRATION])
    expect(f.methods()).toEqual([])
    expect(f.errors().length).toBeGreaterThan(0)
  })

  it('a record that names another tenant than its session is a defect, not a scope of that session', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atB, 'r1', NOTES, 0, 'checkpointed'))
    await f.committed(A, [REGISTRATION])
    expect(f.methods()).toEqual([])
    expect(f.errors().length).toBeGreaterThan(0)
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeB, null)).toEqual({
      kind: 'unavailable',
    })
  })
})

describe('replayFacts.stepCommittedBlocks', () => {
  it('names the checkpointed blocks of the final registration that have a step commit up to through', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const facts = f.holder.replayFacts
    expect(await facts.stepCommittedBlocks(scopeA, { commit: 's1' })).toEqual({
      kind: 'known',
      keys: [NOTES],
    })
    expect(await facts.stepCommittedBlocks(scopeA, { commit: 'r3' })).toEqual({
      kind: 'known',
      keys: [],
    })
    expect(await facts.stepCommittedBlocks(scopeA, null)).toEqual({ kind: 'known', keys: [] })
  })

  it('a checkpoint the log does not hold is unknown, not an empty answer', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: 'gone' })).toEqual({
      kind: 'unknown',
    })
  })

  it('a scope the holder has not seen, and a history that cannot be read, are unavailable', async () => {
    const f = await assembled()
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, null)).toEqual({
      kind: 'unavailable',
    })
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    f.faults.history = true
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: 's3' })).toEqual({
      kind: 'unavailable',
    })
    f.faults.history = false
    f.faults.incomplete = true
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: 's3' })).toEqual({
      kind: 'unavailable',
    })
  })

  it('makes the Runtime Context trust answer replay-incomplete for a finish that leaves out a step-committed block', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    const action = (given: ReplayMaterial): FinishReplayAction => ({
      kind: 'finish-replay',
      scope: scopeA,
      tenant: A.tenant,
      replay: { replay: 'replay-x' },
      through: { commit: 's3' },
      material: given,
      previous: { checkpoint: null, registrationRevision: 0, end: null },
      appliedCommits: [],
    })
    const principal = coordinatorOf(A.tenant, A.session)
    const complete = await f.trust.authority.holder(principal, action(material))
    expect(complete.kind).toBe('authorized')
    const missing = await f.trust.authority.holder(
      principal,
      action({ ...material, checkpoints: [] }),
    )
    expect(missing).toEqual({ kind: 'invalid', reason: 'replay-incomplete' })
  })
})

describe('the runtimeContextReaderEligibility provider', () => {
  describe('readerEligibilityConformance', () => {
    it('passes every case of the handoff suite', async () => {
      const f = await assembled()
      seedA(f)
      await f.committed(A, [REGISTRATION, STEP])
      const handoff = f.handoff()!
      const first = await handoff.current(modelRequest)
      if (first.kind !== 'current') throw new Error(`expected current, got ${first.kind}`)
      const cases = readerEligibilityConformance<unknown>({
        handoff,
        held: { request: modelRequest, eligibility: first.eligibility },
        otherTenant: B.tenant,
      })
      expect(cases.map(item => item.name)).toEqual([
        'held-eligibility-is-current',
        'other-tenant-is-refused',
        'other-consumer-gets-no-held-eligibility',
      ])
      for (const item of cases) await item.run()
    })
  })

  it('answers the held eligibility again without issuing a second one', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const first = await f.handoff()!.current(modelRequest)
    const again = await f.handoff()!.current(modelRequest)
    expect(again).toEqual(first)
    expect(f.methods().filter(method => method === 'issueEligibility')).toHaveLength(1)
    const material = lastInput<Record<string, unknown>>(f, 'issueEligibility')
    expect(material).toMatchObject({
      scope: scopeA,
      tenant: A.tenant,
      consumer: 'model',
      principal: 'reader:a',
      keys: [NOTES, SCRATCH, DRAFT],
      bindings: [],
      supersedes: null,
    })
  })

  it('refuses another tenant before it reads the session or issues', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const reads = f.sessionCalls.length
    const issued = f.methods().length
    expect(await f.handoff()!.current({ ...modelRequest, tenant: B.tenant })).toEqual({
      kind: 'refused',
    })
    expect(f.sessionCalls.length).toBe(reads)
    expect(f.methods().length).toBe(issued)
  })

  it('issues per consumer class: the tool gets its translated binding, not the model keys', async () => {
    const f = await assembled()
    f.append(A, REGISTRATION, add(atA, 'r1', NOTES, 0, 'checkpointed', [modelNeed(NOTES)]))
    f.append(
      A,
      REGISTRATION,
      add(atA, 'r2', DRAFT, 1, 'checkpointed', [modelNeed(DRAFT), toolNeed(DRAFT)]),
    )
    await f.committed(A, [REGISTRATION])
    const answer = await f.handoff()!.current({ ...modelRequest, consumer: 'tool' })
    expect(answer.kind).toBe('current')
    expect(lastInput(f, 'issueEligibility')).toMatchObject({
      consumer: 'tool',
      keys: [],
      bindings: [{ need: `tool:${DRAFT}`, key: DRAFT }],
    })
  })

  it('issues an eligibility with no key to a consumer class that the registrations give nothing to read', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const answer = await f.handoff()!.current({ ...modelRequest, consumer: 'extension' })
    expect(answer.kind).toBe('current')
    expect(lastInput(f, 'issueEligibility')).toMatchObject({
      consumer: 'extension',
      keys: [],
      bindings: [],
    })
  })

  it('recovers a newly minted scope that has no context record with the empty material and issues an empty eligibility', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    const answer = await f.handoff()!.current(modelRequest)
    if (answer.kind !== 'current')
      throw new Error(`expected current, got ${JSON.stringify(answer)}`)
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay', 'issueEligibility'])
    expect(lastInput(f, 'beginReplay')).toMatchObject({ scope: scopeA, through: null })
    expect(lastInput(f, 'issueEligibility')).toMatchObject({ keys: [], bindings: [] })
    const rc = f.ctx.get(runtimeContextKey) as RuntimeContextService<unknown>
    const bound = await rc.bind(answer.eligibility)
    if (bound.kind !== 'bound') throw new Error(`expected bound, got ${bound.kind}`)
    const snapshot = await bound.reader.snapshot()
    expect(snapshot).toMatchObject({ kind: 'success', value: { blocks: [], missing: [] } })
  })

  it('indexes the session scopes on the first notice of a session even when its kinds do not name the creation, and only once', async () => {
    const f = await assembled()
    await f.committed(A, ['intake.routed'])
    await f.committed(A, [REGISTRATION])
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('current')
    expect(scopeReadsOf(f.factsHistoryCalls)).toBe(1)
    expect(scopeReadsOf(f.replayCalls)).toBe(1)
    expect(f.holderCalls).toEqual([])
  })

  it('a scope that no snapshot lists stays unseen, and an ended one is not indexed', async () => {
    const f = await assembled()
    f.endScope(A, scopeA, null)
    await f.committed(A, ['session.created'])
    for (const request of [modelRequest, { ...modelRequest, scope: scopeB, tenant: B.tenant }])
      expect(await f.handoff()!.current(request)).toEqual({
        kind: 'unavailable',
        diagnostic: 'the holder has not seen this scope in the session log',
      })
    expect(f.methods()).toEqual([])
  })

  it('B1 P1: a new scope that ended before its first eligibility is absent, not recovered open, even when no record of its end is read', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    f.endScope(A, scopeA, null)
    await f.committed(A, [ARCHIVED])
    expect(await f.handoff()!.current(modelRequest)).toEqual({ kind: 'absent' })
    expect(f.methods()).toEqual([])
  })

  it('B1: the end of a scope with no other record reaches Runtime Context with the tenant of its session', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    f.endScope(A, scopeA, session => end({ scope: scopeA, tenant: session.tenant }, 'end-1'))
    await f.committed(A, [ARCHIVED])
    expect(await f.handoff()!.current(modelRequest)).toEqual({ kind: 'absent' })
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
    const { material } = lastInput<{ material: ReplayMaterial }>(f, 'finishReplay')
    expect(material).toEqual({
      registrations: [],
      checkpoints: [],
      end: { commit: { commit: 'end-1' } },
    })
  })

  it('B1 P2: a new scope recovered with the empty material and then archived is absent, and Runtime Context ends it', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    const first = await f.handoff()!.current(modelRequest)
    if (first.kind !== 'current') throw new Error(`expected current, got ${JSON.stringify(first)}`)
    f.endScope(A, scopeA, session => end({ scope: scopeA, tenant: session.tenant }, 'end-1'))
    await f.committed(A, [ARCHIVED])
    expect(lastInput(f, 'applyCommit')).toEqual(end(atA, 'end-1'))
    expect(await f.handoff()!.current(modelRequest)).toEqual({ kind: 'absent' })
    const rc = f.ctx.get(runtimeContextKey) as RuntimeContextService<unknown>
    const bound = await rc.bind(first.eligibility)
    const read = bound.kind === 'bound' ? await bound.reader.snapshot() : bound
    expect(read).toMatchObject({ kind: 'refused', reason: 'scope-ended' })
  })

  it('B1: a new scope whose scopes cannot be read is unavailable, and recovered once they read', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    f.faults.scopes = true
    expect(await f.handoff()!.current(modelRequest)).toEqual({
      kind: 'unavailable',
      diagnostic: 'the session scopes: the history read answered unavailable',
    })
    expect(f.methods()).toEqual([])
    f.faults.scopes = false
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('current')
    expect(
      f.replayCalls.every(call => (call.caller as { caller?: unknown }).caller === 'reader'),
    ).toBe(true)
  })

  it('a first-notice scope read that failed is read again on demand, and while it fails its own reason is the answer', async () => {
    const f = await assembled()
    f.faults.scopes = true
    await f.committed(A, ['session.created'])
    const failing = await f.handoff()!.current(modelRequest)
    expect(failing).toEqual({
      kind: 'unavailable',
      diagnostic:
        'the open scopes of a session could not be indexed: the history read answered unavailable',
    })
    f.faults.scopes = false
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('current')
    const reads = f.sessionCalls.length
    f.faults.scopes = true
    await f.committed(B, ['session.created'])
    f.faults.scopes = false
    const before = f.sessionCalls.length
    expect(before).toBeGreaterThan(reads)
    expect(
      (await f.handoff()!.current({ ...modelRequest, scope: scopeB, tenant: A.tenant })).kind,
    ).toBe('unavailable')
    expect(f.sessionCalls.length).toBe(before)
  })

  it('P3: two concurrent first notices of a session share one scope read', async () => {
    const f = await assembled()
    await Promise.all([f.committed(A, ['intake.routed']), f.committed(A, ['run.terminal'])])
    expect(scopeReadsOf(f.factsHistoryCalls)).toBe(1)
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('current')
  })

  it('SCOPE-NARROW: the scopes are read from the session.archived and session.unarchived entries, one kind per read, never from the work snapshot', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('current')
    expect(f.sessionCalls.filter(call => call.method === 'readWork')).toEqual([])
    const scoped = f.sessionCalls
      .filter(call => call.method === 'begin')
      .map(call => (call.input as { kinds: readonly string[] }).kinds)
      .filter(kinds => kinds.some(kind => kind === ARCHIVED || kind === UNARCHIVED))
      .filter(kinds => !kinds.includes(REGISTRATION))
    expect(scoped.length).toBeGreaterThan(0)
    expect(scoped.every(kinds => kinds.length === 1)).toBe(true)
  })

  it('SCOPE-NARROW: an end committed after a read that saw the scope open is read, not remembered', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    f.faults.finish = 1
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('unavailable')
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
    f.endScope(A, scopeA, null)
    await f.committed(A, [ARCHIVED])
    expect(await f.handoff()!.current(modelRequest)).toEqual({ kind: 'absent' })
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
  })

  it('SCOPE-NARROW: a new generation is found from its session.unarchived entry, and the ended one stays absent', async () => {
    const f = await assembled()
    await f.committed(A, ['session.created'])
    f.endScope(A, scopeA, null)
    const next = f.mint(A)
    f.ports.bind(next, A.tenant)
    await f.committed(A, [ARCHIVED, UNARCHIVED])
    expect(await f.handoff()!.current({ ...modelRequest, scope: next })).toMatchObject({
      kind: 'current',
    })
    expect(lastInput(f, 'beginReplay')).toMatchObject({ scope: next, through: null })
    expect(await f.handoff()!.current(modelRequest)).toEqual({ kind: 'absent' })
    expect(f.rcCalls.filter(call => call.method === 'beginReplay')).toHaveLength(1)
  })

  it('reissues with supersedes when a later registration changes the revision', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const first = await f.handoff()!.current(modelRequest)
    if (first.kind !== 'current') throw new Error('fixture: first eligibility')
    f.append(A, REGISTRATION, add(atA, 'r4', 'test.later', 3, 'checkpointed'))
    await f.committed(A, [REGISTRATION])
    const second = await f.handoff()!.current(modelRequest)
    if (second.kind !== 'current') throw new Error(`expected current, got ${second.kind}`)
    expect(second.eligibility).not.toEqual(first.eligibility)
    expect(lastInput(f, 'issueEligibility')).toMatchObject({
      supersedes: first.eligibility,
      registrationRevision: 4,
    })
  })

  it('an eligibility from before a recovery is not handed out again: a new one is issued without supersedes', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const first = await f.handoff()!.current(modelRequest)
    if (first.kind !== 'current') throw new Error('fixture: first eligibility')
    f.append(A, STEP, step(atA, 's4', NOTES, 1))
    f.faults.outOfOrder = 1
    await f.committed(A, [STEP])
    const second = await f.handoff()!.current(modelRequest)
    if (second.kind !== 'current') throw new Error(`expected current, got ${second.kind}`)
    expect(second.eligibility).not.toEqual(first.eligibility)
    const issues = f.rcCalls.filter(call => call.method === 'issueEligibility')
    expect(issues).toHaveLength(2)
    expect(issues[1]!.input).toMatchObject({ supersedes: null, registrationRevision: 3 })
  })

  it('maps the holder authority refusing the issue to refused', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    f.ports.script(call =>
      call.face === 'holder' && call.action.kind === 'issue' ? { kind: 'refused' } : undefined,
    )
    expect(await f.handoff()!.current(modelRequest)).toEqual({ kind: 'refused' })
  })

  it('a scope the holder has not seen is unavailable, never refused or absent', async () => {
    const f = await assembled()
    const answer = await f.handoff()!.current(modelRequest)
    expect(answer.kind).toBe('unavailable')
  })

  it('without the coordinator principal it is unavailable and reads nothing', async () => {
    const f = await assembled()
    seedA(f)
    f.faults.principal = true
    await f.committed(A, [REGISTRATION, STEP])
    expect(f.sessionCalls).toEqual([])
    expect(f.methods()).toEqual([])
  })
})

describe('on real Cordis', () => {
  it('the holder and replay plugins stay absent while runtimeContext is absent: no handoff, no recovery', async () => {
    const f = await assembled({ mount: ['session'] })
    expect(f.handoff()).toBeUndefined()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    expect(f.methods()).toEqual([])
    expect(f.replayCalls).toEqual([])
    expect(f.factsHistoryCalls.length).toBeGreaterThan(0)
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, null)).toEqual({
      kind: 'known',
      keys: [],
    })
    await mount(f.ctx, f.services.rc)
    expect(f.handoff()).toBeDefined()
    await f.committed(A, [REGISTRATION, STEP])
    expect(f.methods()).toEqual(['beginReplay', 'finishReplay'])
  })

  it('the three plugins stay absent while session is absent', async () => {
    const f = await assembled({ mount: ['rc'] })
    expect(f.handoff()).toBeUndefined()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    expect(f.methods()).toEqual([])
    expect(f.sessionCalls).toEqual([])
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, null)).toEqual({
      kind: 'unavailable',
    })
  })

  it('a new Runtime Context provider recovers the scope again before the next eligibility', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('current')
    await f.fibers.get('rc')!.dispose()
    expect(f.handoff()).toBeUndefined()
    await mount(f.ctx, f.services.rc)
    const before = f.rcCalls.length
    const answer = await f.handoff()!.current(modelRequest)
    expect(answer.kind).toBe('current')
    expect(f.methods().slice(before)).toEqual(['beginReplay', 'finishReplay', 'issueEligibility'])
    expect(lastInput(f, 'beginReplay')).toMatchObject({
      supersedes: null,
      through: { commit: 's3' },
    })
  })

  it('a stopped replay sub-plugin no longer listens, and the replay facts still answer from the facts plugin', async () => {
    const f = await assembled()
    seedA(f)
    await f.replayFiber.dispose()
    await f.committed(A, [REGISTRATION, STEP])
    expect(f.methods()).toEqual([])
    expect(f.replayCalls).toEqual([])
    expect(f.factsHistoryCalls.length).toBeGreaterThan(0)
    expect(await f.holder.replayFacts.stepCommittedBlocks(scopeA, { commit: 's3' })).toEqual({
      kind: 'known',
      keys: [NOTES],
    })
    expect((await f.handoff()!.current(modelRequest)).kind).toBe('unavailable')
  })

  it('a stopped facts plugin no longer listens, and the replay facts and the lookup are unavailable', async () => {
    const f = await assembled()
    seedA(f)
    await f.committed(A, [REGISTRATION, STEP])
    const held = f.holder.replayFacts
    await f.factsFiber.dispose()
    expect(await held.stepCommittedBlocks(scopeA, null)).toEqual({ kind: 'unavailable' })
    const before = f.factsCalls.length + f.factsHistoryCalls.length
    f.append(A, REGISTRATION, add(atA, 'r4', 'test.later', 3, 'checkpointed'))
    await f.committed(A, [REGISTRATION])
    expect(f.factsCalls.length + f.factsHistoryCalls.length).toBe(before)
  })

  it('a stopped holder plugin withdraws the handoff', async () => {
    const f = await assembled()
    expect(f.handoff()).toBeDefined()
    await f.holderFiber.dispose()
    expect(f.handoff()).toBeUndefined()
  })
})
