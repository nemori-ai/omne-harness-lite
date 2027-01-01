import {
  agentToolDeliverySchema,
  type AgentDependencies,
  type AgentMeasureEvent,
} from '@omne-harness/agent'
import { testAdoption, testToolDefinition } from '@omne-harness/agent/testing'
import {
  type Access,
  type AgentExecutionId,
  type DurableEvidence,
  type Material,
  type ReceivedCommitResult,
  type ReceivedEntry,
  type Reply,
} from '@omne-harness/agent-contract'
import type { ContentBlock } from '@omne-harness/content-block'
import type { Message } from '@omne-harness/message'
import { tenantEquals } from '@omne-harness/legal-identity'
import {
  agentLoopJournalKey,
  agentToolReceptionTargetsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import {
  decodeDispatchId,
  decodeProviderName,
  decodeResultVersion,
  type DispatchId,
  type ModelDelivery,
  type ModelFault,
  type ModelOperationId,
  type ResultPart,
} from '@omne-harness/model-contract'
import { historySessionOf } from '@omne-harness/session-adapters'
import type {
  ModelViewRead,
  RunEnd,
  SessionCreation,
  SessionHistory,
  loopGraphDigest,
} from '@omne-harness/session-contract'
import {
  createSessionAgentJournalPlugin,
  createSessionHistorySource,
  createSessionJournalInterpretationPlugin,
  createSessionMessageHandoffPlugin,
  createSessionModelLogConsumptionPlugin,
  createSessionToolLogConsumptionPlugin,
  type JournalPublicationReport,
} from '@omne-harness/session-adapters/cordis'
import { createSessionProviderPlugin } from '@omne-harness/session-cordis/cordis'
import { createAgentContextPlugin } from '@omne-harness/agent-context/cordis'
import { judgeBlockIdentity } from '@omne-harness/content-block'
import {
  encodeToolInvocationRef,
  decodeToolCallId,
  decodeToolOperationId,
  encodeToolOperationRef,
  resolveToolInvocationRef,
  type BackgroundSource,
  type ToolDefiniteFailure,
  type ToolOperationId,
  type ToolDelivery,
  type ToolInvokeOutcome,
  type ToolInvocationRef,
  type ToolInvokeRequest,
  type ToolState,
  type ToolTerminal,
  type ToolResultData,
} from '@omne-harness/tool-contract'
import {
  decodeToolDeliveryId,
  decodeToolResultVersion,
  judgeToolInvokeRequest,
} from '@omne-harness/tool-contract/provider'
import {
  creation,
  operationId,
  ordinaryInput,
  sessionId,
} from '@omne-harness/session-contract/testing'
import { decodeScopeRef } from '@omne-harness/runtime-context-contract'
import { createLocalToolReceiver, createToolReceiverState } from '../../src/index.ts'
import {
  createAgentHostLocalPlugin,
  type AgentHostLocalPluginInput,
} from '../../src/host-plugin.ts'
import type { LostContact } from '../../src/host.ts'
import { ASK_AGAIN_MS } from '../../src/stop-asks.ts'
import {
  type LineWorldOptions,
  COORDINATOR,
  SESSION,
  intakeAccess,
  textOf,
  TENANT,
  executionOf,
  ok,
  openLineWorld,
  type ModelAdmission,
  type PluginMount,
} from './world.ts'
import {
  countingStorage,
  createRoundCounters,
  recordStage,
  type MeasureEvent,
  type RoundCounters,
  type StageRecorder,
} from './w2-measure.ts'

type Dependencies = AgentDependencies<unknown, ContentBlock>
type Original = Extract<ResultPart, { kind: 'sealed' }>['block']
type Sleep = (ms: number) => Promise<void>
const sleep: Sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

/** The real Model pushes again after a pause when the receiver did not take the result (push-again). */
const REPUSHES = 20
const REPUSH_MS = 50
const AGAIN = new Set(['unavailable', 'backpressured', 'cancelled-before-accept'])
type Pushed = Awaited<ReturnType<ModelAdmission['pusher']['settled']>>
const pushesAgain = (record: Pushed): boolean =>
  record.status === 'unknown' ||
  (record.status === 'failed' &&
    record.failure.kind === 'rejected' &&
    AGAIN.has(record.failure.failure.kind))
async function pushedUntilTaken(pusher: ModelAdmission['pusher'], first: Pushed): Promise<Pushed> {
  let record = first
  for (let again = 0; again < REPUSHES && pushesAgain(record); again += 1) {
    await sleep(REPUSH_MS)
    record = await pusher.redeliver(record.key)
  }
  return record
}

const text = (id: string, body: string): ContentBlock =>
  ({ kind: 'text', id, visibility: { toHuman: true, toModel: true }, text: body }) as ContentBlock

export const replyText = (id: string, body: string): ContentBlock => text(`blk_${id}`, body)

export function toolCallBlock(callId: string, name = 'read_file'): Original {
  const identity = judgeBlockIdentity({
    id: `blk_${callId}`,
    visibility: { toHuman: true, toModel: true },
  })
  if ('rejected' in identity) throw new Error(identity.rejected)
  return {
    ...identity.ok,
    kind: 'tool_call',
    callId,
    name,
    arguments: { kind: 'object', entries: [] },
  } as unknown as Original
}

export function reasoningStateBlock(id: string, payload = 'opaque'): Original {
  const identity = judgeBlockIdentity({
    id: `blk_${id}`,
    visibility: { toHuman: false, toModel: true },
  })
  if ('rejected' in identity) throw new Error(identity.rejected)
  return {
    ...identity.ok,
    kind: 'reasoning_state',
    payload: { kind: 'string', value: payload },
    pairs: [],
  } as unknown as Original
}

const completedAs = (reason: 'stop' | 'tool-suggestions' | 'limit') =>
  reason === 'limit'
    ? ({ kind: 'completed', reason, truncation: 'output-budget' } as const)
    : ({ kind: 'completed', reason } as const)

export type ModelStep = Readonly<{
  parts: readonly (ContentBlock | Original)[]
  reason: 'stop' | 'tool-suggestions' | 'limit'
  /** The replay range the result settles with, as Model writes it for a reply that carries state. */
  replay?: Readonly<{ scope: string; format: string; call?: string }>
  delayMs?: number
  cost?: string
  /** The output count the account of this call reports, when the step needs one. */
  outputTokens?: string
  partial?: readonly ContentBlock[]
  /** The text of a reply cut short: the call settles with it as the part that did not complete. */
  cut?: string
  /** The call a reply was cut in: the arguments that had come settle as a part that did not complete. */
  cutCall?: Readonly<{ tool: string; value: string }>
  hold?: Promise<unknown>
  /** The call ends failed with this fault instead of completing. */
  fault?: ModelFault
  /** Once `hold` lets go, the call ends interrupted by the stop this answers, as Model ends a call it was asked to stop. */
  stoppedBy?: () => ModelOperationId
}>

export type ModelScript = (admission: ModelAdmission) => ModelStep

export type ModelReplyRecord = Readonly<{
  index: number
  call: string
  definedDelay: number
  actualStart: number
  actualEnd: number
  pushed: unknown
}>

export type ToolStep = Readonly<{
  content: readonly ContentBlock[]
  /** How the call ended; completed when not given. */
  terminal?: ToolTerminal
  delayMs?: number
  hold?: Promise<unknown>
  /** The call moves to the background: its placeholder is pushed first, its result after `hold`. */
  background?: true
  /** After this, the call pushes one more result version, marked late. */
  late?: Promise<unknown>
  /** Tool moves the call to the background when asked to: its placeholder is pushed then. Needs `movableTools`. */
  movable?: true
  /** Tool takes no call: it answers this definite failure, as it does a request it does not allow. */
  refused?: ToolDefiniteFailure
  data?: ToolResultData
}>
export type ToolScript = (index: number, request: ToolInvokeRequest) => ToolStep

function readToolDelivery(
  material: Material<ContentBlock>,
): { tenant: string; delivery: ToolDelivery<ContentBlock> } | null {
  if (material.kind !== 'facts') return null
  const { schema } = material
  if (
    schema.owner !== agentToolDeliverySchema.owner ||
    schema.name !== agentToolDeliverySchema.name ||
    schema.revision !== agentToolDeliverySchema.revision ||
    schema.digest !== agentToolDeliverySchema.digest
  )
    return null
  const value = plainJson(material.value) as { tenant?: unknown; delivery?: unknown } | null
  if (value === null || typeof value !== 'object') return null
  if (
    typeof value.tenant !== 'string' ||
    typeof value.delivery !== 'object' ||
    value.delivery === null
  )
    return null
  return { tenant: value.tenant, delivery: value.delivery as ToolDelivery<ContentBlock> }
}

function plainJson(value: unknown): unknown {
  const tree = value as {
    kind?: string
    value?: unknown
    lexeme?: string
    items?: unknown[]
    entries?: { key: string; value: unknown }[]
  }
  switch (tree?.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tree.value
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return (tree.items ?? []).map(plainJson)
    case 'object':
      return Object.fromEntries(
        (tree.entries ?? []).map(entry => [entry.key, plainJson(entry.value)]),
      )
    default:
      return null
  }
}

type RequestInput = Parameters<NonNullable<Dependencies['toolRequests']>['prepare']>[0]

// Built from what it is asked for, as the trusted source is: the arguments and the definition are the judged ones.
export function preparedRequest(input: RequestInput): ToolInvokeRequest {
  const { consumer, definition, effectiveArguments: effective } = input
  const adoption = (name: string) => testAdoption(`w2-${name}`)
  const original = JSON.stringify(plainJson(input.original.arguments))
  return ok(
    judgeToolInvokeRequest({
      availability: {
        kind: 'available',
        executor: adoption('executor'),
        layer: { kind: 'official' },
        definition,
        name: 'read_file',
      },
      command: null,
      arguments: { original, effective, complete: true },
      label: { intent: null, tool: 'read_file', command: null, preview: '' },
      settings: adoption('settings'),
      context: adoption('context'),
      workspace: null,
      requesterScope: { ref: 'tool-scope' },
      resources: [],
      scope: {
        owner: 'test-scope',
        key: 'one',
        grant: { owner: 'w2', record: 'scope-grant', revision: '1', digest: 'w2:scope-grant' },
      },
      consumer,
      batchDecision: null,
      mode: input.mode ?? 'foreground',
      limits: { concurrency: 1, scopeBudget: null, foregroundMs: null, backgroundAfterMs: null },
    }),
  )
}

export type W2Options = Readonly<{
  model: ModelScript
  modelDelivery?: (delivery: ModelDelivery) => ModelDelivery
  tool?: ToolScript
  defaultDelayMs?: number
  receiverRecords?: number
  root?: string
  storageLimits?: LineWorldOptions['storageLimits']
  maxLoopCalls?: number
  /** The check times of the engine's waits; a delay past the driver's horizon is never released by a save. */
  reconciliationDelaysMs?: readonly number[]
  /** How long an idle instance stays before the host reclaims it; without it, past any test. */
  instanceIdleMs?: number
  denialBackoffMs?: number
  brokenReplyDelaysMs?: readonly number[]
  /** Whose message admission the agent asks: Session's, or the scripted one a case can make reject. */
  handoff?: 'scripted' | 'external'
  compaction?: LineWorldOptions['compaction']
  measure?: LineWorldOptions['measure']
  /** What the Agent of the host measures, as the host's observer gets it. */
  agentMeasure?: (event: AgentMeasureEvent) => void
  progression?: 'evaluate-completion' | 'continue'
  /** Without it the host is given no trusted Tool request source. */
  toolSource?: false
  wrapModelReceiver?: LineWorldOptions['wrapModelReceiver']
  earlier?: 'double' | 'session'
  plugins?: readonly PluginMount[]
  toolRequests?: Partial<NonNullable<Dependencies['toolRequests']>>
  /** The other end of the loop nodes that call a model by its name; a world without it blocks those calls. */
  namedCalls?: NonNullable<Dependencies['namedCalls']>
  destinations?: NonNullable<Dependencies['destinations']>
  contextReads?: NonNullable<Dependencies['contextReads']>
  media?: NonNullable<Dependencies['media']>
  representations?: NonNullable<Dependencies['representations']>
  liveCalls?: NonNullable<Dependencies['liveCalls']>
  liveLine?: NonNullable<Dependencies['liveLine']>
  openings?: NonNullable<Dependencies['openings']>
  report?: (report: JournalPublicationReport) => void
  wrapStorage?: NonNullable<LineWorldOptions['wrapStorage']>
  receivedCommit?: (commit: (input: never) => Promise<unknown>, input: never) => Promise<unknown>
  loops?: LineWorldOptions['loops']
  wrapModels?: LineWorldOptions['wrapModels']
  /** Tool answers a background control for a movable call; every other control stays unscripted. */
  movableTools?: true
  /** The host reports an instance lost when this answers evidence: Session's recovery takes the execution back. */
  lostContact?: LostContact
  deployedTenants?: LineWorldOptions['deployedTenants']
  /** The Tool process the calls of this world are made in: a later process names its calls apart. */
  toolProcess?: string
  enabledExtensions?: Dependencies['enabledExtensions']
  systemExtensions?: Dependencies['systemExtensions']
  inputArrivals?: Dependencies['inputArrivals']
  sources?: LineWorldOptions['sources']
}>

const LONG_RUN_LIMITS = {
  maxCommandBytes: 1 << 30,
  maxRequestBytes: 1 << 30,
  globalInFlightWriteBytes: 2 ** 31,
  maxResponseBytes: 1 << 28,
  maxOperationResponseBytes: 1 << 28,
  globalWriteResponseBytes: 2 ** 31,
  maxReadResultBytes: 1 << 28,
  globalReadResultBytes: 2 ** 31,
  groupMaxInputBytes: 1 << 30,
  groupMaxResponseReservationBytes: 1 << 30,
  journalSizeLimitBytes: 1 << 30,
  walReadPauseBytes: 1 << 30,
  walWriteStopBytes: 2 ** 31,
} as const

const DEFAULT_DELAY_MS = 300
const RELEASES_PER_SAVE = 3
const QUIET_MS = 50

export async function openW2World(options: W2Options) {
  const counters: RoundCounters = createRoundCounters()
  const earlier = options.earlier ?? 'double'
  const delay = options.defaultDelayMs ?? DEFAULT_DELAY_MS
  const replies: ModelReplyRecord[] = []
  const toolRequests: ToolInvokeRequest[] = []
  const toolRequestSource: NonNullable<Dependencies['toolRequests']> = {
    describe: async () => ({
      ok: { kind: 'tool', definition: testToolDefinition(testAdoption('w2-read_file')) },
    }),
    prepare: async input => {
      const request = preparedRequest(input)
      toolRequests.push(request)
      return { ok: request }
    },
    ...options.toolRequests,
  }
  const modelCalls: string[] = []
  const receivedFailures: unknown[] = []
  const receivedEntries: ReceivedEntry[] = []
  const toolPushes: Promise<unknown>[] = []
  const toolLatePushes: Promise<unknown>[] = []
  const toolResults: ToolDelivery<ContentBlock>[] = []
  let recorder: StageRecorder | null = null

  let roundsComplete = 0
  const endedRuns: { run: string; execution: AgentExecutionId; outcome: string }[] = []
  // A Run reads as ended from the moment its commit is stored, a little before that commit answers and `endedRuns`
  // takes it. The readers of the last terminal wait here, so whoever read an end finds it in `endedRuns`.
  let endsRecorded: Promise<unknown> = Promise.resolve()
  let afterSave: () => void = () => undefined
  const observe = (event: unknown): void => {
    if ((event as { kind?: string }).kind === 'round-complete') roundsComplete += 1
    recorder?.observe(event as MeasureEvent)
  }
  class ObservedSession extends createSessionProviderPlugin({ measure: observe }) {
    override get history() {
      return counters.observeHistory(super.history)
    }
  }

  const consumers: {
    ad05?: (target: never) => Promise<unknown>
    ad06?: (target: never) => Promise<unknown>
  } = {}
  const hostPlugin = observedHost(
    options,
    {
      ...(options.toolSource === false ? {} : { toolRequests: toolRequestSource }),
      ...(options.namedCalls === undefined ? {} : { namedCalls: options.namedCalls }),
      ...(options.destinations === undefined ? {} : { destinations: options.destinations }),
      ...(options.contextReads === undefined ? {} : { contextReads: options.contextReads }),
      ...(options.media === undefined ? {} : { media: options.media }),
      ...(options.representations === undefined
        ? {}
        : { representations: options.representations }),
      ...(options.liveCalls === undefined ? {} : { liveCalls: options.liveCalls }),
      ...(options.liveLine === undefined ? {} : { liveLine: options.liveLine }),
      ...(options.openings === undefined ? {} : { openings: options.openings }),
      ...(options.enabledExtensions === undefined
        ? {}
        : { enabledExtensions: options.enabledExtensions }),
      ...(options.systemExtensions === undefined
        ? {}
        : { systemExtensions: options.systemExtensions }),
      ...(options.inputArrivals === undefined ? {} : { inputArrivals: options.inputArrivals }),
    },
    observe,
  )
  const w = await openLineWorld({
    wrapStorage: storage => {
      const counted = countingStorage(storage, counters)
      return options.wrapStorage === undefined ? counted : options.wrapStorage(counted)
    },
    journalPlugin: combination => [
      createSessionAgentJournalPlugin(
        options.report === undefined ? {} : { report: options.report },
      ),
      combination,
    ],
    ...(options.report === undefined ? {} : { journalReport: options.report }),
    handoff: options.handoff ?? 'external',
    ...(options.compaction === undefined ? {} : { compaction: options.compaction }),
    ...(options.measure === undefined ? {} : { measure: options.measure }),
    hostConfig: {
      instanceIdleMs: options.instanceIdleMs ?? 2_000_000_000,
      ...(options.maxLoopCalls === undefined ? {} : { maxLoopCalls: options.maxLoopCalls }),
      ...(options.reconciliationDelaysMs === undefined
        ? {}
        : { reconciliationDelaysMs: options.reconciliationDelaysMs }),
      ...(options.denialBackoffMs === undefined
        ? {}
        : { denialBackoffMs: options.denialBackoffMs }),
      ...(options.brokenReplyDelaysMs === undefined
        ? {}
        : { brokenReplyDelaysMs: options.brokenReplyDelaysMs }),
    },
    ...(options.receiverRecords === undefined ? {} : { receiverRecords: options.receiverRecords }),
    ...(options.root === undefined ? {} : { root: options.root }),
    ...(options.loops === undefined ? {} : { loops: options.loops }),
    ...(options.wrapModels === undefined ? {} : { wrapModels: options.wrapModels }),
    ...(options.deployedTenants === undefined ? {} : { deployedTenants: options.deployedTenants }),
    ...(options.progression === undefined ? {} : { progression: options.progression }),
    ...(options.sources === undefined ? {} : { sources: options.sources }),
    storageLimits: { ...LONG_RUN_LIMITS, ...options.storageLimits },
    hostPlugin,
    ...(earlier === 'session' ? { holder: 'external' as const } : {}),
    sessionProvider: ObservedSession,
    contextPlugin: createAgentContextPlugin({ measure: observe }),
    plugins: ({ combination, coordinator }) => {
      const ad02 = createSessionJournalInterpretationPlugin<string>({ coordinator })
      const handoff = createSessionMessageHandoffPlugin<string>({
        coordinator,
        principalIdentity: principal => `principal:${principal}`,
        provider: testAdoption('w2-handoff'),
      })
      const history =
        earlier === 'session'
          ? (() => {
              const ad04 = createSessionHistorySource({ heads: { sessionOf: headOf } })
              return [[ad04.lowerBound], [ad04.source]] as const
            })()
          : []
      const ad05 = createSessionModelLogConsumptionPlugin<string>({ coordinator })
      const ad06 = createSessionToolLogConsumptionPlugin({
        toolDeliveries: readToolDelivery,
        coordinator,
      })
      consumers.ad05 = ad05.consume as never
      consumers.ad06 = ad06.consume as never
      return [
        ...history,
        [ad02.plugin],
        [ad05.plugin],
        [ad06.plugin],
        [handoff, combination],
        ...(options.plugins ?? []),
      ]
    },
    wrapTransactions: port => ({
      ...port,
      commitLog: value => {
        const commit = port.commitLog
        if (commit === undefined) throw new Error('the Session transactions offer no commitLog')
        const ended = value.observation.consequences.find(
          consequence => consequence.kind === 'ended',
        )
        const answered = commit.call(port, value).then(answer => {
          counters.ad02Commit('ok' in answer)
          if ('ok' in answer && ended !== undefined)
            endedRuns.push({
              run: String(value.observation.run),
              execution: executionOf(value.observation.execution),
              outcome: ended.outcome,
            })
          return answer
        })
        if (ended !== undefined) endsRecorded = Promise.allSettled([endsRecorded, answered])
        return answered
      },
    }),
    wrapProvider: provider => {
      const received = (provider as { received?: { commit: (input: never) => Promise<unknown> } })
        .received
      if (received === undefined) return provider
      return {
        ...provider,
        received: {
          ...received,
          commit: async (input: never) => {
            const commit = received.commit.bind(received)
            const answer = (await (options.receivedCommit?.(commit, input) ??
              commit(input))) as Awaited<Reply<ReceivedCommitResult>>
            if ('failure' in answer) receivedFailures.push(answer)
            else if (answer.ok.kind === 'committed') receivedEntries.push(answer.ok.value.entry)
            return answer
          },
        },
      }
    },
    wrapModelReceiver: receiver => {
      const wrapped = options.wrapModelReceiver?.(receiver) ?? receiver
      return {
        ...wrapped,
        push: async input => {
          const delivery = options.modelDelivery?.(input.delivery) ?? input.delivery
          const answer = await wrapped.push({ ...input, delivery })
          if ('ok' in answer) counters.receive('model')
          return answer
        },
      }
    },
    model: async admission => {
      counters.modelRequest()
      modelCalls.push(String(admission.call))
      const step = options.model(admission)
      const definedDelay = step.delayMs ?? delay
      const { pusher, tenant, call, index } = admission
      const target = { tenant, call }
      const actualStart = performance.now()
      await sleep(definedDelay)
      const dispatch = decodeDispatchId(`mdisp_w2_${index}`)
      const version = decodeResultVersion(`mrver_w2_${index}`)
      if ('failure' in dispatch || 'failure' in version) throw new Error('model identities')
      pusher.controller.start({ ...target, dispatch: dispatch.ok, firstContent: 'observed' })
      if (step.partial !== undefined)
        pusher.controller.emit({
          ...target,
          blocks: step.partial.map(block => ({ kind: 'visible', block })) as never,
        })
      if (step.cost !== undefined) recordCost(admission, dispatch.ok, step)
      if (step.hold !== undefined) await step.hold
      let pushed: unknown
      try {
        pusher.controller.settle({
          ...target,
          version: version.ok,
          termination:
            step.stoppedBy !== undefined
              ? { kind: 'interrupted', control: step.stoppedBy() }
              : step.fault === undefined
                ? completedAs(step.reason)
                : { kind: 'failed', fault: step.fault },
          parts: [
            ...step.parts.map(block => ({ kind: 'sealed' as const, trims: [], block })),
            ...(step.cut === undefined
              ? []
              : [{ kind: 'partial' as const, content: 'text', value: step.cut, trims: [] }]),
            ...(step.cutCall === undefined
              ? []
              : [
                  {
                    kind: 'partial' as const,
                    content: 'tool-arguments',
                    ...step.cutCall,
                    trims: [],
                  },
                ]),
          ] as never,
          source: evidenceOf(`w2/model/${call}`),
          pageSize: 10,
          pageTargetBytes: 65536,
          ...(step.replay === undefined ? {} : { replay: step.replay }),
        })
        pushed = await pushedUntilTaken(pusher, await pusher.settled(target))
        afterSave()
      } catch (error) {
        pushed = { late: String(error) }
      }
      const actualEnd = performance.now()
      replies.push({ index, call: String(call), definedDelay, actualStart, actualEnd, pushed })
      recorder?.stub({
        kind: 'model',
        provider: 'scripted-model',
        invocationId: String(call),
        definedDelay,
        actualStart,
        actualEnd,
      })
      return pushed
    },
  })

  const warnings: string[] = []
  w.ctx.logger.exporter({
    export: message => {
      if (message.type === 'warn') warnings.push(message.args.map(String).join(' '))
    },
  })

  // A save releases the checks that follow it. The engine also checks on time alone (a dependency tried again, a
  // callee asked whether it still holds a call, a control followed): while nothing is saved, time passes too, one
  // near wait per quiet spell.
  let budget = 0
  let releases = 0
  let driving = true
  let quietSince = Date.now()
  afterSave = () => {
    budget += RELEASES_PER_SAVE
    quietSince = Date.now()
  }
  // How long the ordered stop goes on asking is no check of the engine: time reaches it through the waits between two
  // askings, never while an asking is still at work.
  let stoppingFrom: Set<number> | null = null
  const nearWait = (): number | null => {
    const now = Date.parse(w.clock.now())
    stoppingFrom?.add(now)
    const instants = w.clock
      .pending()
      .map(instant => Date.parse(instant))
      .filter(at => at <= now + 60_000 && stoppingFrom?.has(at - ASK_AGAIN_MS) !== true)
    return instants.length === 0 ? null : Math.min(...instants)
  }
  const driver = (async () => {
    while (driving) {
      const quiet = Date.now() - quietSince >= QUIET_MS
      const at = budget > 0 || quiet ? nearWait() : null
      if (at !== null) {
        if (budget > 0) budget -= 1
        else quietSince = Date.now()
        releases += 1
        w.clock.advanceTo(new Date(at).toISOString())
      }
      await sleep(2)
    }
  })()

  const execution = async (): Promise<AgentExecutionId> => {
    const found = await w.runExecution()
    if (found === null) throw new Error('no execution')
    return found
  }
  const agentAccess: Access<unknown> = { principal: COORDINATOR, tenant: TENANT }
  const toolState = createToolReceiverState<unknown>()
  const made = createLocalToolReceiver<unknown>(
    {
      provider: w.receivedProvider,
      access: w.access.port,
      capacity: () => ({
        records: options.receiverRecords ?? 10000,
        bytes: 64 * 1024 * 1024,
        attachments: 10000,
        inFlight: 64,
      }),
      targets: {
        resolve(input) {
          const targets = w.ctx.get(agentToolReceptionTargetsKey)
          if (targets === undefined) throw new Error('agentToolReceptionTargets is not provided')
          return targets.resolve(input)
        },
        forExecution(input) {
          const targets = w.ctx.get(agentToolReceptionTargetsKey)
          if (targets === undefined) throw new Error('agentToolReceptionTargets is not provided')
          return targets.forExecution(input)
        },
      },
    },
    toolState,
  )
  if ('failure' in made) throw new Error(`tool receiver: ${JSON.stringify(made.failure)}`)
  const toolReceiver = made.ok
  const toolScript: ToolScript =
    options.tool ?? (() => ({ content: [text('blk_tool_result', 'tool result')] }))

  const movable = new Map<string, (operation: ToolOperationId) => Promise<unknown>>()
  if (options.movableTools === true)
    w.tools.commands.control.always(async input => {
      const move = input.intent.kind === 'background' ? movable.get(input.reference) : undefined
      if (move === undefined)
        return {
          kind: 'rejected',
          failure: {
            kind: 'unavailable',
            dependency: 'toolRuntime',
            diagnostic: 'toolRuntime has no scripted answer',
          },
        }
      movable.delete(input.reference)
      const parts = ok(resolveToolInvocationRef(input.reference, TENANT))
      const operation = ok(decodeToolOperationId(`top_w2_background_${parts.call}`))
      await move(operation)
      return {
        kind: 'committed',
        operation: ok(encodeToolOperationRef({ ...parts, operation })),
        receipt: {
          operation,
          state: {} as ToolState,
          progress: { kind: 'accepted', evidence: evidenceOf(`w2/tool/background/${parts.call}`) },
        },
      }
    })

  let toolInvokes = 0
  const toolProcess = options.toolProcess ?? 'w2'
  w.tools.invoke.always(async ({ request }): Promise<ToolInvokeOutcome> => {
    counters.toolInvoke()
    const index = (toolInvokes += 1) - 1
    const step = toolScript(index, request)
    if (step.refused !== undefined) return { kind: 'rejected', failure: step.refused }
    const call = `tcall_${toolProcess}_${index}`
    const reference = ok(
      encodeToolInvocationRef({
        tenant: TENANT,
        call: ok(decodeToolCallId(call)),
        admission: ok(decodeToolOperationId(`top_${toolProcess}_${index}`)),
      }),
    )
    toolPushes.push(deliver(index, call, reference, request, step))
    return { kind: 'accepted', reference, state: {} as ToolState, recovered: false }
  })

  async function deliver(
    index: number,
    call: string,
    reference: ToolInvocationRef,
    request: ToolInvokeRequest,
    step: ToolStep,
  ): Promise<unknown> {
    const definedDelay = step.delayMs ?? delay
    const actualStart = performance.now()
    const pushed = async (delivery: ToolDelivery<ContentBlock>) => {
      let answer: Awaited<ReturnType<typeof toolReceiver.push>> | null = null
      for (let attempt = 0; attempt < 200; attempt += 1) {
        answer = await toolReceiver.push({
          access: agentAccess,
          delivery,
          signal: new AbortController().signal,
        })
        if ('ok' in answer) break
        await sleep(20)
      }
      return answer
    }
    const place = async (source: BackgroundSource) => {
      const placed = await pushed({
        kind: 'placeholder',
        key: { kind: 'placeholder', producer: 'tool', reference },
        consumer: request.consumer,
        delivery: ok(decodeToolDeliveryId(`placeholder-w2-${index}`)),
        source,
        label: { intent: 'wait', tool: 'read_file', command: null, preview: '' },
        evidence: evidenceOf(`w2/tool/placeholder/${index}`),
      })
      // A world that was closed took its receiver with it: what its tool still had to deliver has nowhere to go.
      if (!driving) return
      if (placed === null || !('ok' in placed))
        throw new Error(`the placeholder was not saved: ${JSON.stringify(placed)}`)
      afterSave()
    }
    if (step.movable === true)
      movable.set(reference, operation => place({ kind: 'control', operation, by: 'new-input' }))
    await sleep(definedDelay)
    if (step.background === true || request.mode === 'background')
      await place({ kind: 'launched', by: 'request' })
    if (step.hold !== undefined) await step.hold
    const delivery: ToolDelivery<ContentBlock> = {
      kind: 'result',
      key: {
        kind: 'result',
        producer: 'tool',
        reference,
        result: ok(decodeToolResultVersion(`result-w2-${index}`)),
      },
      consumer: request.consumer,
      delivery: ok(decodeToolDeliveryId(`delivery-w2-${index}`)),
      relation: 'original',
      terminal: step.terminal ?? { kind: 'completed' },
      actualTerminal: null,
      effect: { kind: 'not-occurred', evidence: evidenceOf(`w2/tool/effect/${index}`) },
      source: evidenceOf(`w2/tool/result/${index}`),
      value: {
        content: step.content,
        data: step.data ?? { kind: 'none' },
        original: { kind: 'none' },
        attachments: [],
      },
      account: null,
    }
    toolResults.push(delivery)
    const answer = await pushed(delivery)
    if (answer !== null && 'ok' in answer) {
      counters.receive('tool')
      afterSave()
    }
    if (step.late !== undefined)
      toolLatePushes.push(
        step.late.then(() =>
          pushed({
            ...delivery,
            key: { ...delivery.key, result: ok(decodeToolResultVersion(`late-w2-${index}`)) },
            delivery: ok(decodeToolDeliveryId(`late-delivery-w2-${index}`)),
            relation: 'late',
          }),
        ),
      )
    const actualEnd = performance.now()
    recorder?.stub({
      kind: 'tool',
      provider: 'scripted-tool',
      invocationId: call,
      definedDelay,
      actualStart,
      actualEnd,
    })
    return answer
  }

  function recordCost(admission: ModelAdmission, dispatch: DispatchId, step: ModelStep): void {
    const { tenant, call, operation, pusher } = admission
    pusher.controller.recordDispatch({
      tenant,
      call,
      record: {
        dispatch,
        supplier: {
          adoption: testAdoption('cp3-supplier'),
          provider: ok(decodeProviderName('recipient')),
          model: 'model',
          credential: { layer: 'official' },
        },
        intent: operation,
        send: 'started',
        firstContent: 'observed',
        terminal: completedAs(step.reason),
        account: {
          subject: { kind: 'model_call', id: call },
          usage: [
            { name: 'input', state: 'known', lexeme: '10', unit: 'token' },
            ...(step.outputTokens === undefined
              ? []
              : [
                  {
                    name: 'output',
                    state: 'known' as const,
                    lexeme: step.outputTokens,
                    unit: 'token',
                  },
                ]),
          ],
          cost: [{ state: 'known', lexeme: step.cost ?? '0', unit: 'USD', source: 'billable' }],
          trimmed: { state: 'unknown', unit: 'token' },
          place: 'suite',
          duration: { state: 'unknown' },
          receipt: 'received',
          revision: '0',
        },
        materialization: null,
      },
    })
  }

  async function createSession(
    name: string,
    more: Partial<SessionCreation> = {},
    loopGraph?: Parameters<typeof loopGraphDigest>[0],
  ): Promise<void> {
    await w.probeLog.output.read({
      ...agentAccess,
      execution: executionOf('exec-w2-probe-opening'),
      after: null,
      limit: 1,
    })
    w.bindings.controls.bind(TENANT, sessionId(SESSION))
    ok(
      await w.intake.management.create({
        ...intakeAccess,
        operation: operationId(`${name}-create`),
        creation: { ...creation(), ...more },
        ...(loopGraph === undefined ? {} : { loopGraph }),
      }),
    )
    if (earlier !== 'session') return
    const work = ok(await w.probe.readWork(intakeAccess))
    for (const binding of work.contextScopes ?? []) {
      const scope = decodeScopeRef({ ref: binding.scope })
      if ('failure' in scope) throw new Error('the context scope of the session is not a scope ref')
      await w.holdScope(scope.ok)
    }
  }

  async function accept(name: string, body: string): Promise<void> {
    ok(
      await w.intake.work.accept({
        ...intakeAccess,
        operation: operationId(`${name}-accept`),
        value: ordinaryInput(name, body),
      }),
    )
  }

  // Waits for `probe` on later turns, at most `ms`; it must not touch the clock, which the doubles
  // move once after each saved result (`afterSave`).
  async function until(probe: () => boolean | Promise<boolean>, ms = 60_000): Promise<void> {
    const end = Date.now() + ms
    while (!(await probe())) {
      if (Date.now() > end) throw new Error('the condition never held')
      await sleep(20)
    }
  }

  const loopRecord = async (who: AgentExecutionId) => {
    const journal = w.ctx.get(agentLoopJournalKey)
    if (journal === undefined) throw new Error('no loop journal is assembled')
    return journal.loadLoop({ ...agentAccess, execution: who })
  }

  async function modelReferences(): Promise<string[]> {
    const loaded = ok(await loopRecord(await execution()))
    return loaded.effects.flatMap(effect =>
      effect.pending.kind === 'model' ? [effect.pending.reference] : [],
    )
  }

  async function terminalOf() {
    const { run } = ok(await w.probe.readWork(intakeAccess))
    await endsRecorded
    return run.kind === 'terminal' ? run.terminal : null
  }

  async function lastTerminal(): Promise<string | null> {
    const terminal = await terminalOf()
    return terminal === null ? null : String(terminal.run)
  }

  async function lastOutcome(): Promise<string | null> {
    return (await terminalOf())?.outcome ?? null
  }

  async function settled(who: AgentExecutionId): Promise<boolean> {
    const read = await loopRecord(who)
    return 'failure' in read && read.failure.kind === 'terminal'
  }

  let history: SessionHistory<string> | null = null
  async function historyOf(): Promise<SessionHistory<string>> {
    if (history !== null) return history
    let seen: SessionHistory<string> | undefined
    await w.mount({
      name: 'w2-history-reader',
      inject: { session: { caller: 'reader' } },
      apply: (inner: { session: { history: SessionHistory<string> } }) => {
        seen = inner.session.history
      },
    })
    if (seen === undefined) throw new Error('the history reader did not run')
    history = seen
    return seen
  }

  async function readerAccess() {
    const principal = ok(
      await w.workPrincipals.forSession({
        actor: 'coordinator',
        tenant: intakeAccess.tenant,
        session: intakeAccess.session,
      }),
    )
    return { principal, tenant: intakeAccess.tenant, session: intakeAccess.session }
  }

  async function modelView(): Promise<Message[]> {
    const reader = await historyOf()
    const access = await readerAccess()
    const messages: Message[] = []
    let after: string | null = null
    for (;;) {
      const page: ModelViewRead = ok(
        await reader.readModelView({ ...access, basis: null, after, pageBytes: 1_000_000 }),
      )
      if (page.kind !== 'page') throw new Error('the model view changed its epoch')
      messages.push(...page.rows.map(row => row.message))
      if (page.next === null) return messages
      after = page.next
    }
  }

  async function logOf(
    kinds: readonly string[],
  ): Promise<Readonly<{ kind: string; payload: unknown }>[]> {
    const reader = await historyOf()
    const access = await readerAccess()
    const found: { kind: string; payload: unknown }[] = []
    let page = ok(
      await reader.begin({
        ...access,
        kinds: [...kinds],
        from: null,
        direction: 'forward',
        pageBytes: 1_000_000,
      }),
    )
    for (;;) {
      found.push(
        ...page.entries.map(entry => ({ kind: entry.kind, payload: plainJson(entry.payload) })),
      )
      if (page.next === null) return found
      page = ok(await reader.next({ ...access, cursor: page.next }))
    }
  }

  async function logEntries(kind: string): Promise<unknown[]> {
    return (await logOf([kind])).map(entry => entry.payload)
  }

  async function runEnd(run: string): Promise<RunEnd | null> {
    const terminals = (await logEntries('run.terminal')) as {
      terminal?: { run?: unknown }
      end?: RunEnd | null
    }[]
    const found = terminals.find(value => value?.terminal?.run === run)
    if (found === undefined) throw new Error(`the session log holds no run.terminal of ${run}`)
    return found.end ?? null
  }

  async function batchesTaken(run: string): Promise<readonly (readonly string[])[]> {
    const taken = (await logEntries('run.batch-taken')) as {
      run?: unknown
      batch?: { ordered?: string[] }
    }[]
    return taken.filter(value => value?.run === run).map(value => value.batch?.ordered ?? [])
  }

  async function runRound(
    round: number,
    body: string,
    ms = 60_000,
    through: 'terminal' | 'settled' = 'terminal',
  ) {
    counters.begin(round)
    budget = 0
    recorder?.beginRound(round, `round-${round}`)
    try {
      const before = await lastTerminal()
      await accept(`in-${round}`, body)
      await until(async () => {
        const ended = await lastTerminal()
        return ended !== null && ended !== before && endedRuns.some(({ run }) => run === ended)
      }, ms)
      if (through === 'settled') {
        const ended = endedRuns.at(-1)
        if (ended === undefined) throw new Error('no Run ended')
        await until(() => settled(ended.execution), ms)
      }
    } finally {
      counters.end()
    }
    return counters.rounds.at(-1)!
  }

  return {
    ...w,
    async close(): Promise<void> {
      driving = false
      await driver
      await w.close()
    },
    until,
    warnings,
    consumers,
    /** The ordered stop of the host, as the release tree stops it. */
    stopHost: () => {
      stoppingFrom = new Set([Date.parse(w.clock.now())])
      return hostPlugin.quiesceAll({ signal: new AbortController().signal, left: () => 60_000 })
    },
    releases: () => releases,
    roundCompletes: () => roundsComplete,
    lastTerminal,
    lastOutcome,
    endedRuns: (): readonly { run: string; execution: AgentExecutionId; outcome: string }[] =>
      endedRuns,
    modelReferences,
    settled,
    runEnd,
    batchesTaken,
    modelView,
    logOf,
    runRound,
    createSession,
    accept,
    counters,
    replies,
    toolRequests,
    toolRequestSource,
    modelCalls,
    receivedFailures,
    receivedEntries,
    toolPushes,
    toolLatePushes,
    toolResults,
    toolReceiver,
    toolState,
    execution,
    agentAccess,
    startRecording: (logCount: () => number = () => w.commits.length): StageRecorder => {
      recorder = recordStage({ logCount })
      return recorder
    },
    isOwnTenant: (who: Access<unknown>) => tenantEquals(who.tenant, TENANT),
    executionOf,
  }
}

// The host the world runs: the production local host given the doubles' dependencies, each engine event observed.
function observedHost(
  options: Pick<W2Options, 'lostContact' | 'agentMeasure'>,
  supplied: Omit<AgentHostLocalPluginInput, 'measure' | 'lostContact' | 'deferReception'>,
  observe: (event: unknown) => void,
) {
  return createAgentHostLocalPlugin({
    ...supplied,
    measure: event => {
      observe(event)
      options.agentMeasure?.(event)
    },
    ...(options.lostContact === undefined ? {} : { lostContact: options.lostContact }),
  })
}

function headOf(evidence: DurableEvidence) {
  const named = historySessionOf(evidence)
  return named !== null && named.tenant === textOf(TENANT) && named.session === SESSION
    ? { tenant: TENANT, session: sessionId(SESSION) }
    : null
}

const HOST_SERVICES = {
  conditions: 'agentConditions',
  handoff: 'agentMessageHandoff',
  models: 'modelRuntime',
  requests: 'agentRequests',
} as const

/** Brings the drive's next check: the world's clock moves only when told to, one reconciliation delay at a time. */
export async function nextCheck(w: W2World): Promise<void> {
  await w.until(() => w.clock.pending().length > 0)
  w.clock.advanceTo(new Date(Date.parse(w.clock.now()) + 1_000).toISOString())
}

/** A service the host reads on every call, as the engine and the current loop both meet it: a test replaces a method on it in place. */
export function hostService<K extends keyof typeof HOST_SERVICES>(
  w: W2World,
  name: K,
): Dependencies[K] {
  const found = w.ctx.get(HOST_SERVICES[name]) as Dependencies[K] | undefined
  if (found === undefined) throw new Error(`no ${HOST_SERVICES[name]} is provided`)
  return found
}

export function evidenceOf(record: string): DurableEvidence {
  return { owner: 'w2', record, revision: '1', digest: `w2:${record}` }
}

export type W2World = Awaited<ReturnType<typeof openW2World>>
