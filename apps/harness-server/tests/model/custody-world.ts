import { withoutProducts } from '@omne-harness/model'
import { Context, type Fiber, type Plugin } from '@deepseek-ai/cordis'
import {
  createAgentModelReceiver,
  createModelReceiverState,
  type ModelReceiverDependencies,
} from '@omne-harness/agent'
import {
  decodeActionId,
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeAgentOperationId,
  decodeConsumptionId,
  decodeInputId,
  type AcceptedInput,
  type AgentExecutionId,
  type AgentJournal,
  type AgentLoopJournal,
  type DurableEvidence,
  type LoopJournalOpen,
  type LoopRecordEntry,
  type ModelReceptionTargets,
  type PendingCall,
} from '@omne-harness/agent-contract'
import {
  agentJournalEntriesKey,
  agentJournalKey,
  agentLoopJournalKey,
  agentMaterialsKey,
  agentModelReceptionTargetsKey,
  agentReceivedCommitsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import {
  createModelRuntime,
  type ModelConfiguration,
  type SendResources,
} from '@omne-harness/model'
import { createTestModelDependencies, testLiveHosting } from '@omne-harness/model/testing'
import {
  decodeModelCallId,
  decodeModelInstanceId,
  decodeModelOperationId,
  decodeProviderName,
  encodeModelInvocationRef,
  type ConsumerRef,
  type LlmModelRequest,
  type ModelCallId,
  type ModelResultReceiver,
} from '@omne-harness/model-contract'
import {
  MODEL_SEND,
  type ModelCommands,
  type ModelDriveInput,
  type TransportFact,
} from '@omne-harness/model-contract/provider'
import { requestRepresentation } from '@omne-harness/model-contract/provider'
import { createScriptedTransport } from '@omne-harness/model-contract/testing'
import {
  ModelClockService,
  ModelCommandsService,
  ModelHostAuthorityService,
  modelRuntimeKey,
} from '@omne-harness/model-cordis-contract/cordis'
import {
  createMemoryResultPushLedger,
  createModelRuntimeLocalPlugin,
} from '@omne-harness/model-host-local/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type {
  SessionAccess,
  SessionCommand,
  SessionTransactionPort,
} from '@omne-harness/session-contract'
import {
  adoptedInitializationFixture,
  creation,
  evidence,
  guard,
  initializationFixtureFacts,
  initializationFixtureGuard,
  memoryAccess,
  operationId,
  ordinaryInput,
} from '@omne-harness/session-contract/testing'
import { sessionExecutionStatusKey } from '@omne-harness/session-adapters/cordis'
import { sessionTransactionsKey } from '@omne-harness/session-cordis-contract/cordis'
import { openLoopWhenLocated } from '../support/open-loop.ts'
import { agentCustodyOf, createModelEvidence } from '../../src/model/evidence.ts'
import { defineRow } from '../../src/row.ts'
import {
  agentJournalCombination,
  createAgentJournalRow,
} from '../../src/rows/agent-journal/index.ts'
import { sessionStorageRow } from '../../src/rows/session-storage/index.ts'
import { storageRow } from '../../src/rows/storage/index.ts'
import { endCancelled, requestCancel } from '../rows/agent-journal/cancel-scene.ts'
import { declared, loadTree, makeBase, type LoadedTree } from '../rows/session-fixtures/tree.ts'
import { accessPolicyRow, providerConfig } from '../rows/storage/fixtures/tree.ts'

export function ok<T, F>(outcome: Outcome<T, F>): T {
  if ('failure' in outcome) throw new Error(JSON.stringify(outcome.failure))
  return outcome.ok
}
const must = <T>(outcome: Outcome<T, unknown>): T => ok(outcome as Outcome<T, never>)

const AGENT = '@omne-harness/agent'
export const SHARE = 1

const ADOPTION = {
  owner: 'o',
  name: 'agent-consumer-evidence',
  revision: '1',
  digest: '0'.repeat(64),
}
const PRINCIPAL = Object.freeze({ subject: 'model-host' })
const SETTINGS = { concurrencyLimit: 4, scanBatchSize: 10, delaysMs: [25] }
const LIMITS = {
  maxConcurrentCalls: 4,
  maxRedeliveries: 2,
  maxCleanupSteps: 8,
  delaysMs: [50, 100, 200],
  maxPendingAccountsPerTenant: 4,
  costLookupAfterMs: [0, 0, 0],
}
const CONFIGURATION: ModelConfiguration = {
  outputBatchBytes: 1,
  outputBatchDelayMs: 0,
  observerBufferBytes: 4096,
  observerCheckIntervalMs: 25,
  resultPageTargetBytes: 4096,
  readIdleMs: 1000,
}
const request: LlmModelRequest = {
  kind: 'llm',
  profile: ADOPTION,
  suppliers: [
    {
      adoption: ADOPTION,
      provider: must(decodeProviderName('test.invalid')),
      model: 'test',
      credential: { layer: 'official' },
    },
  ],
  fallback: false,
  retryPolicy: ADOPTION,
  parameters: [],
  system: [],
  messages: [],
  tools: [],
  toolChoice: 'none',
  declarations: [
    { produces: 'test.invalid/test', accepts: ['test.invalid/test'], foreignThinking: 'omit' },
  ],
  representation: ADOPTION,
  parameterAdoptions: [],
  source: ADOPTION,
}
const ANSWER: readonly Exclude<TransportFact, { kind: 'ended' }>[] = [
  { kind: 'block-open', index: '0', content: 'text', mode: 'append' },
  { kind: 'block-delta', index: '0', delta: 'kept' },
]
const ENDING = { kind: 'completed', reason: 'limit', truncation: 'output-budget' } as const

const callOf = (name: string): ModelCallId => must(decodeModelCallId(`mcall_${name}`))
const modelOp = (name: string) => must(decodeModelOperationId(`mop_${name}`))
const agentOp = (text: string) => must(decodeAgentOperationId(text))

function expectSettled(read: Outcome<unknown, Readonly<{ kind: string }>>) {
  if ('ok' in read || read.failure.kind !== 'terminal')
    throw new Error('fixture: the execution has not settled')
}

/** The Run ends without taking the result of a call; it stays received. */
const resultLeft = (_name: string, index: number): LoopRecordEntry => ({
  kind: 'custody',
  call: index + 1,
  action: null,
  why: 'cancel',
})

const DEFINITION = { owner: 'test', name: 'definition', revision: '1', digest: 'test:definition' }
const PROVIDER = { owner: 'test', name: 'message-handoff', revision: '1', digest: 'test:handoff' }
const LOOP = {
  name: 'careful',
  version: 'sha256:careful-v1',
  attendance: 'attended',
  closing: 'custody',
} as const

function openInputOf(
  access: SessionAccess<string>,
  execution: AgentExecutionId,
  grant: DurableEvidence,
  initial: AcceptedInput,
): LoopJournalOpen<string> {
  const entry = agentOp(`open-${access.session}`)
  const runtime = {
    instance: must(decodeAgentInstanceId('instance-1')),
    scope: evidence(`scope/${execution}`),
    definition: DEFINITION,
    grant,
  }
  const invoke = {
    kind: 'invoke' as const,
    operation: entry,
    execution,
    initial,
  }
  const handoff = { kind: 'input' as const, execution, entry, input: initial.id }
  return {
    ...access,
    execution,
    operation: entry,
    originals: [
      {
        entry: invoke,
        handoff,
        outcome: {
          request: {
            kind: 'input',
            reference: handoff,
            entry: invoke,
            source: { kind: 'external-input', input: initial.id },
          },
          origin: { kind: 'invoke', ...runtime },
          provider: PROVIDER,
          qualification: evidence(`qualification/${entry}`),
          record: evidence(`record/${entry}`),
          decision: {
            kind: 'prepared',
            message: initial.content,
            admission: evidence(`admission/${entry}`),
          },
        },
      },
    ],
    runtime,
    adoption: LOOP,
  }
}

async function journalTree(base: ReturnType<typeof makeBase>) {
  const combination = agentJournalCombination()
  const policy = accessPolicyRow(request => ({
    kind: 'allowed',
    evidence: evidence(`access/${request.operation}`),
  }))
  const seen: { ctx?: Context } = {}
  const probe = defineRow({
    row: 'model-records',
    implementation: 'contract-double',
    manifest: { provides: [], injects: [], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: 'model-records-view',
      apply(ctx: Context) {
        seen.ctx = ctx
      },
    } satisfies Plugin.Object,
  })
  const tree = await loadTree({
    base,
    rows: [
      declared(
        storageRow,
        providerConfig(base.storageRoot, {
          maxCommandsPerCommit: 256,
          maxJsonDepth: 256,
        }),
      ),
      declared(policy.plugin),
      declared(sessionStorageRow, {
        combinationVersion: combination.combinationVersion,
        directoryFile: base.directoryFile,
        domainRule: 'organization-account/1',
      }),
      // This world has no Runtime Context: the journal here does not tell the model.
      declared(createAgentJournalRow(), {
        combinationVersion: combination.combinationVersion,
      }),
      declared(probe),
    ],
  })
  const view = seen.ctx
  if (view === undefined) throw new Error('the model-records view did not load')
  const service = <T>(key: string): T => {
    const found = tree.service<T>(key)
    if (found === undefined) throw new Error(`the tree provides no ${key}`)
    return found
  }
  return { tree, view, service }
}

type JournalTree = Awaited<ReturnType<typeof journalTree>>

async function openRun(t: JournalTree, access: SessionAccess<string>) {
  const port = t.service<SessionTransactionPort<string>>(sessionTransactionsKey)
  const loops = t.service<AgentLoopJournal<string>>(agentLoopJournalKey)
  const value = creation({ initial: ordinaryInput('input-1') })
  const create: SessionCommand = {
    kind: 'create',
    input: {
      tenant: access.tenant,
      session: access.session,
      operation: operationId(`create-${access.session}`),
      creation: value,
    },
  }
  ok(
    await port.commit({
      access,
      command: create,
      guards: [
        initializationFixtureGuard(
          initializationFixtureFacts(create, null, adoptedInitializationFixture(create)),
        ),
      ],
    }),
  )
  const started = ok(
    await port.commit({
      access,
      command: {
        kind: 'startRun',
        input: {
          tenant: access.tenant,
          session: access.session,
          operation: operationId(`start-${access.session}`),
          entry: 'interactive',
          candidate: value.definition.candidate,
          instance: { owner: 'agent', id: 'instance-1' },
        },
      },
      guards: [
        guard('evidence-bridge', 'login-entry', { session: access.session, operation: 'start' }),
      ],
    }),
  )
  const snapshot = ok(await port.readWork(access))
  if (snapshot.run.kind !== 'active') throw new Error('not active')
  const execution = must(decodeAgentExecutionId(snapshot.run.execution.execution))
  const admitted = ok(await port.readInput({ ...access, input: snapshot.run.initial[0] }))
  const initial: AcceptedInput = {
    id: must(decodeInputId(admitted.input)),
    content: admitted.message,
    source: started.receipt.source,
    priority: 'ordinary',
  }
  const opened = ok(
    await openLoopWhenLocated(
      loops,
      openInputOf(access, execution, started.receipt.source, initial),
    ),
  )
  ok(
    await port.commit({
      access,
      command: {
        kind: 'receive',
        input: {
          tenant: access.tenant,
          session: access.session,
          operation: operationId(`handed-${access.session}`),
          fact: {
            kind: 'input-handover',
            input: String(initial.id) as never,
            execution,
            result: { kind: 'accepted', receipt: opened.receipt.evidence as DurableEvidence },
          },
        },
      },
      guards: [],
    }),
  )
  return execution
}

function consumerOf(execution: AgentExecutionId): ConsumerRef {
  return { owner: AGENT, work: `${execution}/step-1`, position: 'I3', purpose: 'main' }
}

async function waitOn(
  t: JournalTree,
  access: SessionAccess<string>,
  execution: AgentExecutionId,
  names: readonly string[],
) {
  const loops = t.service<AgentLoopJournal<string>>(agentLoopJournalKey)
  const loaded = ok(await loops.loadLoop({ ...access, execution }))
  const authority = loaded.executionAttachment
  if (authority === null) throw new Error('fixture: attached')
  const calls = names.map((name): Extract<PendingCall, { kind: 'model' }> => ({
    kind: 'model',
    purpose: 'main',
    action: must(decodeActionId(`action-${name}`)),
    reference: must(
      encodeModelInvocationRef({
        tenant: access.tenant,
        call: callOf(name),
        admission: modelOp(`admit-${name}`),
      }),
    ),
    consumption: must(decodeConsumptionId(`cons-${name}`)),
    position: consumerOf(execution),
    fixed: evidence(`request-${name}`),
  }))
  // Each call as the loop issues it: asked, past its before-call pass, then out with its effect.
  const append = calls.flatMap(({ action }, index): LoopRecordEntry[] => {
    const call = index + 1
    const target = { kind: 'model' as const, action }
    const point = 'before_model_call' as const
    return [
      { kind: 'asked', call, target, request: null },
      { kind: 'agent-pass', call, point, action: null, chain: [] },
      { kind: 'agent-passed', call, point, action: null, outcome: 'go', effect: null },
      { kind: 'issued', call, target },
    ]
  })
  ok(
    await loops.appendLoop({
      ...access,
      execution,
      operation: agentOp('pending-calls'),
      authority,
      expected: loaded.revision,
      append,
      events: [],
      effects: calls.map(pending => ({ pending, action: pending.action, authority })),
      caller: { kind: 'none' },
    }),
  )
}

function modelRecords(custody: { open: boolean; view?: Context }) {
  const handoffs: unknown[] = []
  const release = createModelEvidence(ADOPTION, {
    initial: () => undefined,
    reader: () => undefined,
    receive: () => undefined,
    custody: () => (custody.open && custody.view ? agentCustodyOf(custody.view) : undefined),
    onDisk: () => Promise.resolve(true),
  })
  const memory = createTestModelDependencies<unknown>({
    start: '2026-11-04T00:00:00.000Z',
    maxWaiters: 32,
    maxQueued: 32,
    sends: [],
    owners: [{ consumerOwner: AGENT, work: { kind: 'exempt' }, evidence: ADOPTION }],
    authority: {
      authorize: ({ access, action }) =>
        access.principal === PRINCIPAL
          ? { ok: { owner: 'identity', subject: 'model-host', revision: '1' } }
          : { failure: { kind: 'denied', action } },
      execution: () => ({ ok: { owner: 'host', subject: 'channel', revision: '1' } }),
    },
    evidence: [
      {
        adoption: ADOPTION,
        continuity: given => ({ ok: given.source }),
        materialization: given => ({
          ok: {
            owner: 'host',
            record: `${given.call}/${given.dispatch}`,
            revision: '1',
            digest: '1'.repeat(64),
          },
        }),
        receive: given => ({
          ok: {
            window: given.window,
            batchDigest: given.batchDigest,
            paused: true,
            noPrefetch: true,
          },
        }),
        lateFact: () => ({ failure: { kind: 'invalid', field: 'source', reason: 'untrusted' } }),
        retry: () => ({
          failure: { kind: 'unavailable', dependency: 'retry', diagnostic: 'none' },
        }),
        handoff: given => release.handoff(given),
      },
    ],
    limits: {
      scanPageCalls: 10,
      resultPageParts: 4,
      resultPageTargetBytes: 4096,
      readIdleMs: 1000,
      unacknowledgedResults: SHARE,
    },
    sending: {
      credentials: {
        layerOf: () => ({ failure: { kind: 'unavailable' } }),
        resolve: input =>
          input.purpose === MODEL_SEND
            ? { ok: new Map([['apiKey', 'synthetic-credential']]) }
            : { failure: { kind: 'unavailable' } },
      },
      sources: [
        {
          profile: ADOPTION,
          supplier: ADOPTION,
          provider: must(decodeProviderName('test.invalid')),
          model: 'test',
          official: true,
          current: () => ({ ok: { authorized: true } }),
        },
      ],
    },
  })
  const raw = memory.dependencies.commands
  /** Knobs of the hard cases: a cleanup that fails until turned off; pushes answered unknown after the receiver saved. */
  const faults = { cleanupFails: false, unknownAfterSave: 0 }
  const commands: ModelCommands<unknown> = {
    ...raw,
    handoff: async ack => {
      handoffs.push(ack.operation)
      return raw.handoff(ack)
    },
    advanceCleanup: input =>
      faults.cleanupFails
        ? Promise.resolve({
            failure: { kind: 'unavailable', dependency: 'model-records', diagnostic: 'test' },
          })
        : raw.advanceCleanup(input),
  }
  return {
    memory,
    raw,
    commands,
    handoffs,
    faults,
    ledger: createMemoryResultPushLedger(),
  }
}

type Records = ReturnType<typeof modelRecords>
type Provider = ModelReceiverDependencies<unknown>['provider']

async function modelHost(root: Context, t: JournalTree, records: Records, tenant: TenantId) {
  const resources: SendResources<unknown> = {
    async acquire(demand) {
      const script = createScriptedTransport({
        receipt: {
          supplier: demand.supplier.adoption,
          representation: requestRepresentation(demand.request),
          payloadDigest: 'a'.repeat(64),
        },
        facts: ANSWER,
        ending: { kind: 'terminated', termination: ENDING },
        rejection: null,
      })
      return {
        ok: {
          transport: script.transport,
          openWithCredential() {
            throw new Error('this fixture has no live binding')
          },
          startWithCredential: (materialized, _value, signal) =>
            withoutProducts(materialized.start(signal)),
          release: async () => {},
        },
      }
    },
  }
  class Authority extends ModelHostAuthorityService<unknown> {
    readonly resolve = async (target: { tenant: TenantId; call: ModelCallId }) => ({
      ok: {
        principal: PRINCIPAL,
        tenant: target.tenant,
        call: target.call,
        instance: must(decodeModelInstanceId(`minst_${target.call.slice('mcall_'.length)}`)),
        operation: modelOp(`claim-${target.call.slice('mcall_'.length)}`),
        continuity: { owner: 'host', record: target.call, revision: '1', digest: '1'.repeat(64) },
      } satisfies ModelDriveInput<unknown>,
    })
  }
  class Clock extends ModelClockService {
    readonly now = () => new Date().toISOString()
    readonly waitUntil = (instant: string, signal: AbortSignal) =>
      new Promise<'elapsed' | 'cancelled'>(resolve => {
        const timer = setTimeout(
          () => resolve('elapsed'),
          Math.max(0, Date.parse(instant) - Date.now()),
        )
        signal.addEventListener('abort', () => {
          clearTimeout(timer)
          resolve('cancelled')
        })
      })
  }
  const commands = records.commands
  class Commands extends ModelCommandsService<unknown> {
    declare readonly admit: ModelCommands<unknown>['admit']
    declare readonly recall: ModelCommands<unknown>['recall']
    declare readonly scanPending: ModelCommands<unknown>['scanPending']
    declare readonly loadRecovery: ModelCommands<unknown>['loadRecovery']
    declare readonly loadControl: ModelCommands<unknown>['loadControl']
    declare readonly loadOrigin: ModelCommands<unknown>['loadOrigin']
    declare readonly loadRequest: ModelCommands<unknown>['loadRequest']
    declare readonly claim: ModelCommands<unknown>['claim']
    declare readonly prepareDispatch: ModelCommands<unknown>['prepareDispatch']
    declare readonly recordMaterialization: ModelCommands<unknown>['recordMaterialization']
    declare readonly recordSend: ModelCommands<unknown>['recordSend']
    declare readonly openReceiveWindow: ModelCommands<unknown>['openReceiveWindow']
    declare readonly preserve: ModelCommands<unknown>['preserve']
    declare readonly recordLateFact: ModelCommands<unknown>['recordLateFact']
    declare readonly prepareRetry: ModelCommands<unknown>['prepareRetry']
    declare readonly decideRetry: ModelCommands<unknown>['decideRetry']
    declare readonly settle: ModelCommands<unknown>['settle']
    declare readonly control: ModelCommands<unknown>['control']
    declare readonly recordPropagation: ModelCommands<unknown>['recordPropagation']
    declare readonly acquireRead: ModelCommands<unknown>['acquireRead']
    declare readonly nextRead: ModelCommands<unknown>['nextRead']
    declare readonly endRead: ModelCommands<unknown>['endRead']
    declare readonly handoff: ModelCommands<unknown>['handoff']
    declare readonly abandon: ModelCommands<unknown>['abandon']
    declare readonly confirmAccount: ModelCommands<unknown>['confirmAccount']
    declare readonly advanceCleanup: ModelCommands<unknown>['advanceCleanup']
    declare readonly keepWarm: ModelCommands<unknown>['keepWarm']
    declare readonly releaseWarmth: ModelCommands<unknown>['releaseWarmth']
    declare readonly endKeepAlive: ModelCommands<unknown>['endKeepAlive']
    declare readonly query: ModelCommands<unknown>['query']
    declare readonly dispatches: ModelCommands<unknown>['dispatches']
    constructor(ctx: Context) {
      super(ctx)
      Object.assign(this, commands)
    }
  }
  const Host = createModelRuntimeLocalPlugin({
    provider: given =>
      createModelRuntime(
        {
          commands: given.commands,
          send: records.memory.controls.send.createSender({ resources, commands: given.commands }),
          retry: records.memory.dependencies.retry,
          instances: given.host,
          clock: given.clock,
          live: testLiveHosting({ events: given.liveEvents }),
        },
        CONFIGURATION,
      ),
    qualifyObservation: async () => ({ ok: undefined }),
    results: {
      ledger: records.ledger,
      limits: LIMITS,
      recovery: { scopes: async () => ({ ok: [{ principal: PRINCIPAL, tenant }] }) },
    },
  })
  const fibers: Fiber[] = [root.plugin(Authority), root.plugin(Clock), root.plugin(Commands)]
  for (const fiber of fibers) await fiber
  const host = root.plugin(Host, { ...SETTINGS })
  await host
  fibers.push(host)
  const agentReceiver = () =>
    ok(
      createAgentModelReceiver<unknown>(
        {
          provider: {
            journal: t.service<Provider['journal']>(agentJournalKey),
            entries: t.service<Provider['entries']>(agentJournalEntriesKey),
            materials: t.service<Provider['materials']>(agentMaterialsKey),
            received: t.service<NonNullable<Provider['received']>>(agentReceivedCommitsKey),
          },
          access: {
            check: async () => ({ kind: 'allowed', evidence: evidence('agent-access') }),
          },
          targets: t.service<ModelReceptionTargets<unknown>>(agentModelReceptionTargetsKey),
          models: root.get(modelRuntimeKey)!.calls,
          capacity: () => ({ records: 10, bytes: 1_000_000, attachments: 10, inFlight: 4 }),
        },
        createModelReceiverState<unknown>(),
      ),
    )
  // The Agent receiver as registered: it saves first, then answers unknown as many times as asked.
  const answering = (inner: ModelResultReceiver<unknown>): ModelResultReceiver<unknown> => ({
    async push(input) {
      const reply = await inner.push(input)
      if (!('ok' in reply) || records.faults.unknownAfterSave === 0) return reply
      records.faults.unknownAfterSave -= 1
      return { failure: { kind: 'outcome-unknown' } }
    },
  })
  const register = async () => {
    const receiver = answering(agentReceiver())
    const fiber = root.plugin({
      name: 'agent-receiver-registration',
      inject: [modelRuntimeKey],
      apply: (inner: Context) => {
        inner.modelRuntime.registerResultReceiver(AGENT, receiver)
      },
    })
    await fiber
    return fiber
  }
  let registrar: Fiber | null = await register()
  return {
    async dropReceiver() {
      await registrar?.dispose()
      registrar = null
    },
    async addReceiver() {
      registrar = await register()
    },
    admit(access: SessionAccess<string>, execution: AgentExecutionId, name: string) {
      return root.get(modelRuntimeKey)!.calls.admit({
        principal: PRINCIPAL,
        tenant: access.tenant,
        call: callOf(name),
        operation: modelOp(`admit-${name}`),
        request,
        consumer: consumerOf(execution),
      })
    },
    async stop() {
      await registrar?.dispose()
      for (const fiber of fibers.reverse()) await fiber.dispose()
    },
  }
}

export async function custodyOf(records: Records, access: SessionAccess<string>, name: string) {
  const found = ok(
    await records.raw.recall({
      principal: PRINCIPAL,
      tenant: access.tenant,
      call: callOf(name),
      admission: modelOp(`admit-${name}`),
    }),
  )
  if (found.kind !== 'found') throw new Error(`call ${name} is not found`)
  return found.state.custody
}

export function pushRecord(records: Records, access: SessionAccess<string>, name: string) {
  return records.ledger.read({ tenant: access.tenant, call: callOf(name) })
}

export async function until(check: () => boolean | Promise<boolean>, label: string) {
  for (let tries = 0; tries < 1500; tries += 1) {
    if (await check()) return
    await new Promise(resolve => setTimeout(resolve, 2))
  }
  throw new Error(`timed out waiting for ${label}`)
}

export async function custodyWorld(names: readonly string[], open = true) {
  const base = makeBase()
  const custody: { open: boolean; view?: Context } = { open }
  const access = memoryAccess('custody', 'custody-session')
  const records = modelRecords(custody)
  let t = await journalTree(base)
  custody.view = t.view
  const execution = await openRun(t, access)
  await waitOn(t, access, execution, names)
  let host = await modelHost(t.tree.root, t, records, access.tenant)
  const run = async () => {
    const loops = t.service<AgentLoopJournal<string>>(agentLoopJournalKey)
    const { executionAttachment } = ok(await loops.loadLoop({ ...access, execution }))
    if (executionAttachment === null) throw new Error('fixture: attached')
    return { access, execution, authority: executionAttachment }
  }
  return {
    access,
    execution,
    records,
    custody,
    admit: (name: string) => host.admit(access, execution, name),
    dropReceiver: () => host.dropReceiver(),
    addReceiver: () => host.addReceiver(),
    async acknowledge(name: string, operation: string, custody: DurableEvidence) {
      const found = ok(
        await records.raw.recall({
          principal: PRINCIPAL,
          tenant: access.tenant,
          call: callOf(name),
          admission: modelOp(`admit-${name}`),
        }),
      )
      if (found.kind !== 'found' || found.state.phase !== 'settled')
        throw new Error(`call ${name} is not settled`)
      return records.commands.handoff({
        principal: PRINCIPAL,
        tenant: access.tenant,
        call: callOf(name),
        operation: modelOp(operation),
        result: found.state.settlement.version,
        evidence: { kind: 'retained', custody },
      })
    },
    async beginRead(name: string, operation: string) {
      const found = ok(
        await records.raw.recall({
          principal: PRINCIPAL,
          tenant: access.tenant,
          call: callOf(name),
          admission: modelOp(`admit-${name}`),
        }),
      )
      if (found.kind !== 'found' || found.state.phase !== 'settled')
        throw new Error(`call ${name} is not settled`)
      return records.commands.acquireRead({
        principal: PRINCIPAL,
        tenant: access.tenant,
        call: callOf(name),
        operation: modelOp(operation),
        result: found.state.settlement.version,
      })
    },
    endRead(name: string, read: Parameters<ModelCommands<unknown>['endRead']>[0]['read']) {
      return records.commands.endRead({
        principal: PRINCIPAL,
        tenant: access.tenant,
        call: callOf(name),
        read,
      })
    },
    tree: (): LoadedTree => t.tree,
    /** The person cancels the Run; the calls it has out go on. */
    async cancel() {
      ok(await requestCancel(t.service<AgentJournal<string>>(agentJournalKey), await run()))
    },
    /** The cancelled Run ends, and the Session takes all it told: the Journal then drops what the execution received. */
    async settle() {
      const journal = t.service<AgentJournal<string>>(agentJournalKey)
      const loops = t.service<AgentLoopJournal<string>>(agentLoopJournalKey)
      ok(await endCancelled(loops, await run(), access, undefined, names.map(resultLeft)))
      const at = { ...access, execution }
      const status = t.service<Context[typeof sessionExecutionStatusKey]>(sessionExecutionStatusKey)
      const { emittedThrough: through } = ok(await status.read(at)).output
      if (through === null) throw new Error('fixture: a Run that ended told so')
      ok(await journal.acknowledge({ ...at, operation: agentOp('taken'), through, receipt: null }))
      expectSettled(await loops.loadLoop(at))
    },
    async reload(openAfter: boolean) {
      await host.stop()
      await t.tree.dispose()
      custody.open = openAfter
      t = await journalTree(base)
      custody.view = t.view
      host = await modelHost(t.tree.root, t, records, access.tenant)
    },
    async restart(openAfter: boolean) {
      await host.stop()
      await t.tree.dispose()
      records.ledger = createMemoryResultPushLedger()
      custody.open = openAfter
      t = await journalTree(base)
      custody.view = t.view
      host = await modelHost(t.tree.root, t, records, access.tenant)
    },
    async dispose() {
      await host.stop()
      await t.tree.dispose()
      base.release()
    },
  }
}
