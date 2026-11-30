import { Context, type Fiber } from '@deepseek-ai/cordis'
import { createAgentRuntime, type AgentProvider } from '@omne-harness/agent'
import {
  createTestAgentDependencies,
  type TestAgentControls,
  type TestAgentDependenciesOptions,
} from '@omne-harness/agent/testing'
import {
  decodeAgentExecutionId,
  decodeExecutionAttachmentId,
  type Access,
  type AgentClock,
  type AgentExecutionId,
  type AgentInstanceId,
  type DurableEvidence,
  type AgentJournal,
  type AgentJournalEntries,
  type AgentJournalEntry,
  type AgentLoopJournal,
  type AgentRegistrationHandle,
  type AgentState,
  type Failure,
  type LoopRecordEntry,
} from '@omne-harness/agent-contract'
import {
  ActionAdmissionService,
  AgentAccessCheckService,
  AgentAdoptionsService,
  AgentClockService,
  AgentJournalEntriesService,
  AgentJournalService,
  AgentMaterialsService,
  AgentReceivedCommitsService,
  ModelReceptionTargetsService,
  CurrentConditionsService,
  DecisionCardsService,
  ExtensionImplementationsService,
  MessageHandoffService,
  ModelSelectionService,
  RegisteredReadsService,
  RequestPreparationService,
  ContextCompactionService,
  CompactionInputStoreService,
  LoopDefinitionsService,
  LoopJournalService,
  LoopProgramsService,
  RunCancelsService,
  LoopSelectionService,
  agentInstancesPlugin,
} from '@omne-harness/agent-cordis-contract/cordis'
import { unchosenLoops } from '@omne-harness/agent-contract/testing'
import type { AgentInstanceSlotInput } from '@omne-harness/agent-cordis-contract'
import {
  accountCodec,
  organizationCodec,
  tenant,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { Admission, ModelResultReceiver, ModelRuntime } from '@omne-harness/model-contract'
import {
  ModelRuntimeService,
  createModelResultReceiverTable,
  type ModelResultReceiverTable,
} from '@omne-harness/model-cordis-contract/cordis'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { AgentHostConfig } from '../src/host-config.ts'
import { createAgentHostPlugin, type AgentHostPlugin } from '../src/host-plugin.ts'
import type { RuntimeFactory } from '../src/host.ts'

export type Principal = string

function parsed<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error('fixture identity text does not parse')
  return result.value
}

export const tenants: Readonly<Record<'a' | 'b', TenantId>> = {
  a: tenant(
    parsed(organizationCodec.parse(`org_${'0'.repeat(26)}`)),
    parsed(accountCodec.parse(`acc_${'1'.repeat(26)}`)),
  ),
  b: tenant(
    parsed(organizationCodec.parse(`org_${'2'.repeat(26)}`)),
    parsed(accountCodec.parse(`acc_${'3'.repeat(26)}`)),
  ),
}

export const HOST_PRINCIPAL = 'agent-host-maintainer'

export const scope = { owner: 'session', record: 'slot-session', revision: '1', digest: 'sha256:s' }
export const definitions = {
  first: { owner: 'agents', name: 'planner', revision: '1', digest: 'sha256:first' },
  'other-definition': { owner: 'agents', name: 'planner', revision: '2', digest: 'sha256:other' },
} as const

export const IDLE_MS = 60_000

export const hostConfig: AgentHostConfig = {
  observerBufferBytes: 1024,
  reconciliationDelaysMs: [0],
  reconciliationBatchLimit: 8,
  denialBackoffMs: 0,
  toolConcurrency: 1,
  jointCommits: [],
  coordination: 'standalone',
  compactionProvider: {
    authority: 'test-compaction',
    adoption: { owner: 'test', name: 'compaction', revision: '1', digest: 'd' },
  },
  loopGuardPolicy: { owner: 'agents', name: 'loop-guard', revision: '1', digest: 'sha256:guard' },
  instanceIdleMs: IDLE_MS,
}

export function caller(name: 'a' | 'b'): Access<Principal> {
  return { principal: `caller-${name}`, tenant: tenants[name] }
}

export function slotOf(
  name: 'a' | 'b',
  variant: keyof typeof definitions = 'first',
): AgentInstanceSlotInput<Principal> {
  return { ...caller(name), scope, definition: definitions[variant] }
}

export async function entriesOf<P>(
  entries: AgentJournalEntries<P>,
  input: Access<P> & Readonly<{ execution: AgentExecutionId }>,
): Promise<readonly AgentJournalEntry[]> {
  const found: AgentJournalEntry[] = []
  let after: string | null = null
  for (;;) {
    const page = await entries.read({ ...input, after, limit: 50 })
    if ('failure' in page) throw new Error(`entries read failed: ${JSON.stringify(page.failure)}`)
    found.push(...page.ok.items.map(item => item.entry))
    if (page.ok.caughtUp) return found
    after = page.ok.next
  }
}

export function ok<T>(outcome: Outcome<T, unknown>): T {
  if ('failure' in outcome) throw new Error(`expected success, got ${JSON.stringify(outcome)}`)
  return outcome.ok
}

type Runtime = AgentProvider<unknown>['runtime']

function present<T>(value: T | undefined, key: string): T {
  if (value === undefined) throw new Error(`the world provides no ${key}`)
  return value
}

export async function turns(count = 20): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

export const INJECTED = [
  'agentAccessCheck',
  'agentJournal',
  'agentAdoptions',
  'agentConditions',
  'agentRequests',
  'agentCompaction',
  'agentCompactionInputs',
  'agentModelSelection',
  'agentMessageHandoff',
  'agentClock',
  'modelRuntime',
  'agentJournalEntries',
  'agentMaterials',
  'agentReceivedCommits',
  'agentModelReceptionTargets',
  'agentLoopJournal',
  'agentLoopSelection',
  'agentLoopDefinitions',
  'agentLoopPrograms',
  'agentRunCancels',
  'agentHostPrincipal',
] as const
export type Injected = (typeof INJECTED)[number]

export const PROVIDED = [
  'agentInstanceHost',
  'agentPublicationAuthority',
  'agentExecutionRecovery',
  'agentExecutionControl',
  'agentNestedActions',
  'agentInstanceProvision',
] as const

type Constructor = new (ctx: Context) => object

const services: Readonly<Record<Exclude<Injected, 'agentHostPrincipal'>, unknown>> = {
  agentAccessCheck: AgentAccessCheckService,
  agentJournal: AgentJournalService,
  agentAdoptions: AgentAdoptionsService,
  agentConditions: CurrentConditionsService,
  agentRequests: RequestPreparationService,
  agentCompaction: ContextCompactionService,
  agentCompactionInputs: CompactionInputStoreService,
  agentModelSelection: ModelSelectionService,
  agentMessageHandoff: MessageHandoffService,
  agentClock: AgentClockService,
  modelRuntime: ModelRuntimeService,
  agentJournalEntries: AgentJournalEntriesService,
  agentMaterials: AgentMaterialsService,
  agentReceivedCommits: AgentReceivedCommitsService,
  agentModelReceptionTargets: ModelReceptionTargetsService,
  agentLoopJournal: LoopJournalService,
  agentLoopSelection: LoopSelectionService,
  agentLoopDefinitions: LoopDefinitionsService,
  agentLoopPrograms: LoopProgramsService,
  agentRunCancels: RunCancelsService,
}

export function serve(
  root: Context,
  key: keyof typeof services,
  port: object,
  receivers?: ModelResultReceiverTable<unknown>,
): Fiber {
  const Definition = services[key] as new (ctx: Context, table?: unknown) => object
  return root.plugin({
    name: `${key}-double`,
    apply(ctx: Context) {
      Object.assign(new Definition(ctx, key === 'modelRuntime' ? receivers : undefined), port)
    },
  })
}

const stageServices = [
  [ExtensionImplementationsService, 'extensions'],
  [DecisionCardsService, 'cards'],
  [ActionAdmissionService, 'admission'],
  [RegisteredReadsService, 'reads'],
] as const

async function serveStages(root: Context, controls: TestAgentControls<Principal>): Promise<void> {
  for (const [Definition, name] of stageServices) {
    const port = controls[name].port
    await root.plugin({
      name: `agent-${name}-double`,
      apply(ctx: Context) {
        Object.assign(new (Definition as unknown as Constructor)(ctx), port)
      },
    })
  }
  await root.plugin({
    name: 'tool-runtime-double',
    apply(ctx: Context) {
      ctx.provide('toolRuntime', controls.tools.port)
    },
  })
}

type Retirement = Readonly<{ instance: AgentInstanceId; generation: number; reason: string }>

export type World = Readonly<{
  root: Context
  host: Fiber
  controls: TestAgentControls<Principal>
  fibers: Readonly<Record<string, Fiber>>
  provision: Context['agentInstanceProvision']
  directory: Context['agentInstances']
  instanceHost: Context['agentInstanceHost']
  recovery: Context['agentExecutionRecovery']
  control: Context['agentExecutionControl']
  nested: Context['agentNestedActions']
  retired: Retirement[]
  errors: string[]
  warnings: string[]
  admits: Outcome<Admission, unknown>[]
  journalCalls: JournalCall[]
  handles: Map<AgentInstanceId, AgentRegistrationHandle<unknown>>
  quiesced: AgentInstanceId[]
  quiesceAnswers: QuiesceScript[]
  plugin: AgentHostPlugin
  receivers: ModelResultReceiverTable<unknown>
  /** The current loop's runtime the factory made for `instance`, invoked past the host's split. */
  currentRuntime(instance: AgentInstanceId): Runtime
  refuseNext(operation: string, principal?: Principal): void
  advance(ms: number): void
  dispose(): Promise<void>
}>

export type JournalCall = Readonly<{ method: 'load' | 'recordControl'; principal: unknown }>

export type QuiesceScript = 'drained' | 'unresolved' | 'hang' | 'throw' | 'drained-kept'

export type WorldOptions = Readonly<{
  factory?: 'plain' | 'duties'
  /** The assembly's proof source for an instance this host does not run. */
  lostContact?: (instance: AgentInstanceId) => DurableEvidence | null
  omit?: Injected
  config?: unknown
  plugin?: AgentHostPlugin
  dependencies?: TestAgentDependenciesOptions<Principal>
  stages?: boolean
  pushTo?: 'host'
  clock?: (port: AgentClock) => AgentClock
  journal?: (port: AgentJournal<Principal>) => AgentJournal<Principal>
  /** The loop ports in place of the ones under which no session chooses a loop. */
  loops?: Partial<ReturnType<typeof unchosenLoops<unknown>>>
}>

export function occupied(instance: AgentInstanceId): AgentState {
  return {
    kind: 'occupied',
    instance,
    execution: ok(decodeAgentExecutionId('held-execution')),
    executionAttachment: ok(decodeExecutionAttachmentId('held-attachment')),
  }
}

function withRuntimeDuties(
  world: Pick<World, 'handles' | 'quiesced' | 'quiesceAnswers'>,
): RuntimeFactory {
  return async (dependencies, options) => {
    const made = await createAgentRuntime(dependencies, options)
    const handle = dependencies.registration
    if ('failure' in made || handle === null) return made
    const { instance } = options.binding
    world.handles.set(instance, handle)
    let draining = false
    const refuse = (diagnostic: string): Outcome<never, Failure> =>
      fail({ kind: 'unavailable', owner: 'runtime-duties', diagnostic })
    const { runtime } = made.ok
    return succeed({
      ...made.ok,
      runtime: {
        instance: runtime.instance,
        invoke(input) {
          if (draining) return Promise.resolve(refuse('the runtime is draining'))
          handle.report({ state: occupied(instance) })
          return runtime.invoke(input)
        },
        resume(input) {
          if (draining) return Promise.resolve(refuse('the runtime is draining'))
          return runtime.resume(input)
        },
      },
      control: {
        handOver: input => made.ok.control.handOver(input),
        async quiesce(input) {
          draining = true
          world.quiesced.push(instance)
          const decision = await dependencies.access.check({
            access: { principal: input.principal, tenant: input.tenant },
            operation: 'quiesce',
            target: { kind: 'instance', instance },
          })
          if (decision.kind !== 'allowed') {
            draining = false
            return fail({ kind: 'denied', action: 'quiesce' })
          }
          const script = world.quiesceAnswers.shift() ?? 'drained'
          if (script === 'unresolved') {
            draining = false
            return succeed({ kind: 'unresolved', remaining: [], evidence: input.reason })
          }
          if (script === 'hang') return new Promise(() => {})
          if (script === 'throw') throw new Error('the runtime broke during quiesce')
          if (script === 'drained-kept')
            return succeed({ kind: 'drained', remaining: [], evidence: input.reason })
          const withdrawn = await handle.withdraw(input)
          if ('failure' in withdrawn) return withdrawn
          return succeed({ kind: 'drained', remaining: [], evidence: input.reason })
        },
      },
    })
  }
}

/** A loop journal that opens `execution` and reads back `entries`, and takes no commit: the engine drives it no further. */
export function recordedLoop(
  execution: AgentExecutionId,
  entries: readonly LoopRecordEntry[],
): AgentLoopJournal<unknown> {
  const evidence = { owner: 'test-loops', record: 'r', revision: '1', digest: 'sha256:r' }
  return {
    openLoop: async input =>
      succeed({
        receipt: {
          operation: input.operation,
          execution,
          revision: '1',
          evidence,
          state: 'applied',
        },
        authority: {
          execution,
          executionAttachment: ok(decodeExecutionAttachmentId('loop-attachment')),
          instance: input.runtime.instance,
          generation: '1',
          source: evidence,
        },
      }) as never,
    appendLoop: async () => fail({ kind: 'unavailable', owner: 'test-loops', diagnostic: 'none' }),
    loadLoop: async () =>
      succeed({
        revision: '1',
        entries,
        inputWatermark: evidence,
        effects: [],
        controls: [],
      }) as never,
  }
}

export async function openWorld(options: WorldOptions = {}): Promise<World> {
  const root = new Context()
  const receivers = createModelResultReceiverTable<unknown>()
  const { dependencies, controls } = createTestAgentDependencies<Principal>({
    ...options.dependencies,
    ...(options.pushTo === 'host'
      ? {
          resolveReceiver: (owner: string) =>
            receivers.resolve(owner) as ModelResultReceiver<Principal> | null,
        }
      : {}),
  })
  controls.tools.queries.contact.always(() => ({ ok: { kind: 'holding' } }))
  const admits: Outcome<Admission, unknown>[] = []
  const models: ModelRuntime<Principal> = {
    ...dependencies.models,
    calls: {
      ...dependencies.models.calls,
      async admit(input) {
        const admitted = await dependencies.models.calls.admit(input)
        admits.push(admitted)
        return admitted
      },
    },
  }
  const journalCalls: JournalCall[] = []
  const base = controls.journal.port
  const logged: typeof base = {
    ...base,
    load(input) {
      journalCalls.push({ method: 'load', principal: input.principal })
      return base.load(input)
    },
    recordControl(input) {
      journalCalls.push({ method: 'recordControl', principal: input.principal })
      return base.recordControl(input)
    },
  }
  const journal = options.journal?.(logged) ?? logged
  const refusals: { operation: string; principal: Principal | undefined }[] = []
  controls.access.check.always(input => {
    const at = refusals.findIndex(
      refusal =>
        refusal.operation === input.operation &&
        (refusal.principal === undefined || refusal.principal === input.access.principal),
    )
    if (at < 0)
      return { kind: 'allowed', evidence: { ...scope, record: `access/${input.operation}` } }
    refusals.splice(at, 1)
    return { kind: 'denied' }
  })
  const errors: string[] = []
  const warnings: string[] = []
  root.logger.exporter({
    levels: { default: 2 },
    export: message => {
      if (message.type === 'error') errors.push(String(message.args[0]))
      if (message.type === 'warn') warnings.push(String(message.args[0]))
    },
  })
  const retired: Retirement[] = []
  root.on('agent-cordis-contract/instance-retired', (_tenant, instance, generation, reason) => {
    retired.push({ instance, generation, reason })
  })
  const loops = { ...unchosenLoops<unknown>(), ...options.loops }
  const ports: Readonly<Record<keyof typeof services, object>> = {
    agentAccessCheck: controls.access.port,
    agentJournal: journal,
    agentAdoptions: controls.adoptions.port,
    agentConditions: controls.conditions.port,
    agentRequests: controls.requests.port,
    agentCompaction: dependencies.compaction,
    agentCompactionInputs: {
      ...dependencies.compactionInputs,
      freeze: async () => ({
        failure: { kind: 'unavailable', owner: 'fixture', diagnostic: 'not scripted' },
      }),
    },
    agentModelSelection: controls.selection.port,
    agentMessageHandoff: controls.handoff.port,
    agentClock: options.clock?.(controls.clock.port) ?? controls.clock.port,
    modelRuntime: models,
    agentJournalEntries: controls.journal.provider.entries,
    agentMaterials: controls.materials.port,
    agentReceivedCommits: present(controls.journal.provider.received ?? undefined, 'received'),
    agentModelReceptionTargets: controls.journal.targets,
    agentLoopJournal: loops.journal,
    agentLoopSelection: loops.selection,
    agentLoopDefinitions: loops.definitions,
    agentLoopPrograms: loops.programs,
    agentRunCancels: loops.runs,
  }
  const fibers: Record<string, Fiber> = {}
  for (const key of Object.keys(services) as (keyof typeof services)[]) {
    if (key === options.omit) continue
    fibers[key] = serve(root, key, ports[key], receivers)
    await fibers[key]
  }
  if (options.stages === true) await serveStages(root, controls)
  if (options.omit !== 'agentHostPrincipal') root.provide('agentHostPrincipal', HOST_PRINCIPAL)
  const handles = new Map<AgentInstanceId, AgentRegistrationHandle<unknown>>()
  const quiesced: AgentInstanceId[] = []
  const quiesceAnswers: QuiesceScript[] = []
  const made: RuntimeFactory =
    options.factory === 'duties'
      ? withRuntimeDuties({ handles, quiesced, quiesceAnswers })
      : (deps, opts, extras) => createAgentRuntime(deps, opts, extras)
  // The current loop's runtime of each instance, until segment C removes it: the receiver tests start their executions on
  // it, since this host has no Session to record a loop execution in.
  const currents = new Map<string, Runtime>()
  const factory: RuntimeFactory = async (deps, opts, extras) => {
    const created = await made(deps, opts, extras)
    if ('ok' in created) currents.set(String(opts.binding.instance), created.ok.runtime)
    return created
  }
  const configured = 'config' in options
  const plugin =
    options.plugin ??
    createAgentHostPlugin(
      factory,
      options.lostContact === undefined ? {} : { lostContact: options.lostContact },
    )
  const host = root.plugin(plugin, (configured ? options.config : hostConfig) as AgentHostConfig)
  host.then(undefined, () => undefined)
  const directoryFiber = root.plugin(agentInstancesPlugin)
  if (options.omit === undefined && !configured) {
    await host
    await directoryFiber
  } else {
    await turns(5)
  }
  return {
    root,
    host,
    controls,
    fibers,
    get provision() {
      return present(root.get('agentInstanceProvision'), 'agentInstanceProvision')
    },
    get directory() {
      return present(root.get('agentInstances'), 'agentInstances')
    },
    get instanceHost() {
      return present(root.get('agentInstanceHost'), 'agentInstanceHost')
    },
    get recovery() {
      return present(root.get('agentExecutionRecovery'), 'agentExecutionRecovery')
    },
    get control() {
      return present(root.get('agentExecutionControl'), 'agentExecutionControl')
    },
    get nested() {
      return present(root.get('agentNestedActions'), 'agentNestedActions')
    },
    retired,
    errors,
    warnings,
    admits,
    journalCalls,
    handles,
    quiesced,
    quiesceAnswers,
    plugin,
    receivers,
    currentRuntime(instance) {
      return present(currents.get(String(instance)), `the current runtime of ${instance}`)
    },
    refuseNext(operation, principal) {
      refusals.push({ operation, principal })
    },
    advance(ms) {
      const at = Date.parse(controls.clock.now()) + ms
      ok(controls.clock.advanceTo(new Date(at).toISOString()))
    },
    async dispose() {
      await root.fiber.dispose()
    },
  }
}
