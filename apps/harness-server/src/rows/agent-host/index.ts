import type { Context } from '@deepseek-ai/cordis'
import { cacheWarmthPlugin } from './cache-warmth.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { createAgentTelemetry, type AgentMeasure } from '@omne-harness/agent'
import {
  agentCacheWarmthSettingsPlugin,
  agentHostPlugin,
  createAgentHostLocalPlugin,
  type AgentHostConfig,
  type AgentHostLocalPluginInput,
  type AgentHostPlugin,
} from '@omne-harness/agent-host-local/cordis'
import {
  agentAccessCheckKey,
  agentAdoptionsKey,
  agentCacheWarmthKey,
  agentClockKey,
  agentConditionsKey,
  agentCompactionKey,
  agentCompactionInputsKey,
  agentDecisionCardsKey,
  agentExecutionControlKey,
  agentExtensionsKey,
  agentNestedActionsKey,
  agentExecutionRecoveryKey,
  agentInstanceProvisionKey,
  agentJournalEntriesKey,
  agentJournalKey,
  agentLoopDefinitionsKey,
  agentLoopGraphsKey,
  agentLoopJournalKey,
  agentRunCancelsKey,
  agentLoopSelectionKey,
  agentMaterialsKey,
  agentMessageHandoffKey,
  agentModelSelectionKey,
  agentPublicationAuthorityKey,
  agentReceivedCommitsKey,
  agentModelReceptionTargetsKey,
  agentRequestsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { modelRuntimeKey } from '@omne-harness/model-cordis-contract/cordis'
import { toolProgramAdmissionKey } from '@omne-harness/tool-cordis-contract/cordis'
import { telemetryKey } from '@omne-harness/telemetry-cordis-contract/cordis'
import { defineRow, type RowBody, type RowHandle } from '../../row.ts'
import { monotonicClock } from '../../shutdown.ts'
import type { RowAsks } from '../../types.ts'
import { processInstance } from '../telemetry/instance.ts'
import { agentHostEntries } from './entries.ts'
import { programAdmissionPlugin } from './program-admission.ts'

const AGENT_HOST_PRINCIPAL = 'agentHostPrincipal'

export type AgentToolRequests = NonNullable<AgentHostLocalPluginInput['toolRequests']>

export type AgentHostRowInput = Readonly<{
  toolRequestsOf?: (ctx: Context) => AgentToolRequests
  namedCallsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['namedCalls']>
  destinationsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['destinations']>
  contextReadsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['contextReads']>
  mediaOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['media']>
  representationsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['representations']>
  liveCallsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['liveCalls']>
  liveLineOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['liveLine']>
  openingsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['openings']>
  enabledExtensionsOf?: (
    ctx: Context,
  ) => NonNullable<AgentHostLocalPluginInput['enabledExtensions']>
  systemExtensionsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['systemExtensions']>
  inputArrivalsOf?: (ctx: Context) => NonNullable<AgentHostLocalPluginInput['inputArrivals']>
  measure?: AgentMeasure
  lostContact?: NonNullable<AgentHostLocalPluginInput['lostContact']>
  /** What the sources above ask the tree for at each read, besides the ports of the stages. */
  asks?: RowAsks
}>

function agentMeasureOf(ctx: Context): AgentMeasure {
  return createAgentTelemetry(ctx.telemetry, { instance: processInstance }).measure
}

const REQUIRED_JOINT_COMMIT = 'message'

type Issue = Readonly<{ message: string }>
type Judged =
  | { issues?: never; value: AgentHostConfig }
  | { value?: never; issues: readonly Issue[] }

const memberSchema = agentHostPlugin.Config as unknown as {
  '~standard': { validate(value: unknown): Judged }
}

export const agentHostRowConfig = {
  '~standard': {
    version: 1 as const,
    vendor: 'harness-server/agent-host',
    validate(value: unknown): Judged {
      const judged = memberSchema['~standard'].validate(value)
      if (judged.issues !== undefined) return judged
      if (!judged.value.jointCommits.includes(REQUIRED_JOINT_COMMIT))
        return {
          issues: [
            {
              message:
                'jointCommits: the session-log Journal of this release needs `message` (R2-D93)',
            },
          ],
        }
      return judged
    },
  },
}

function signalAt(deadline: number): AbortSignal {
  const left = Math.ceil(deadline - monotonicClock.now())
  return left > 0 ? AbortSignal.timeout(left) : AbortSignal.abort()
}

/** One run that gives no answer is then one row not settled, and not each row behind it as well. */
const LEFT_FOR_LATER_ROWS_MS = 1000

function handleOf(plugin: AgentHostPlugin): RowHandle {
  return {
    // The host receives results from its start on: a generation that stands by does not hold the receivers.
    start: async () => plugin.startReceiving(),
    async stop(deadline) {
      const left = deadline - monotonicClock.now()
      const until = deadline - Math.min(LEFT_FOR_LATER_ROWS_MS, left / 2)
      const answer = await plugin.quiesceAll({
        signal: signalAt(until),
        left: () => until - monotonicClock.now(),
      })
      return answer.kind === 'settled'
        ? { kind: 'settled' }
        : { kind: 'incomplete', detail: answer.detail }
    },
  }
}

function bodyOver(pluginOf: (ctx: Context) => AgentHostPlugin): RowBody {
  return async (ctx, config) => {
    const plugin = pluginOf(ctx)
    await plugin.apply(ctx, config as AgentHostConfig)
    return handleOf(plugin)
  }
}

const AGENT_HOST_PROVIDES = [
  agentPublicationAuthorityKey,
  agentExecutionRecoveryKey,
  agentExecutionControlKey,
  agentNestedActionsKey,
  agentInstanceProvisionKey,
  agentCacheWarmthKey,
  toolProgramAdmissionKey,
]

const STAGE_PORTS = [agentExtensionsKey, agentDecisionCardsKey] as const

export function createAgentHostRowOver(
  pluginOf: (ctx: Context) => AgentHostPlugin,
  { services, points }: RowAsks = { services: [], points: [] },
) {
  return defineRow({
    row: 'agent-host',
    implementation: 'real',
    manifest: {
      provides: AGENT_HOST_PROVIDES,
      injects: [
        agentJournalKey,
        agentJournalEntriesKey,
        agentMaterialsKey,
        agentReceivedCommitsKey,
        agentModelReceptionTargetsKey,
        agentAccessCheckKey,
        agentAdoptionsKey,
        agentConditionsKey,
        agentRequestsKey,
        agentCompactionKey,
        agentCompactionInputsKey,
        agentModelSelectionKey,
        agentMessageHandoffKey,
        modelRuntimeKey,
        agentClockKey,
        agentLoopJournalKey,
        agentLoopSelectionKey,
        agentLoopDefinitionsKey,
        agentLoopGraphsKey,
        agentRunCancelsKey,
        AGENT_HOST_PRINCIPAL,
        telemetryKey,
        tenantIndependentSettingsKey,
      ],
      sameProviderGroup: null,
      asks: { services: [...STAGE_PORTS, ...services], points },
    },
    lifecycle: { kind: 'body', phase: 'business' },
    swap: 'implementation',
    contracts: Object.fromEntries(AGENT_HOST_PROVIDES.map(key => [key, `${key}/1`])),
    entries: agentHostEntries(),
    // None of these is of a generation: they read a setting, or ask the entry that serves at each call. A topic between
    // the processes is answered once, so a generation that stands by could not answer it too.
    fixed: [agentCacheWarmthSettingsPlugin, cacheWarmthPlugin, programAdmissionPlugin],
    Config: agentHostRowConfig,
    body: bodyOver(pluginOf),
  })
}

export function createAgentHostRow(input: AgentHostRowInput = {}) {
  const pluginOf = (ctx: Context) =>
    createAgentHostLocalPlugin({
      ...(input.toolRequestsOf === undefined ? {} : { toolRequests: input.toolRequestsOf(ctx) }),
      ...(input.namedCallsOf === undefined ? {} : { namedCalls: input.namedCallsOf(ctx) }),
      ...(input.destinationsOf === undefined ? {} : { destinations: input.destinationsOf(ctx) }),
      ...(input.contextReadsOf === undefined ? {} : { contextReads: input.contextReadsOf(ctx) }),
      ...(input.mediaOf === undefined ? {} : { media: input.mediaOf(ctx) }),
      ...(input.representationsOf === undefined
        ? {}
        : { representations: input.representationsOf(ctx) }),
      ...(input.liveCallsOf === undefined ? {} : { liveCalls: input.liveCallsOf(ctx) }),
      ...(input.liveLineOf === undefined ? {} : { liveLine: input.liveLineOf(ctx) }),
      ...(input.openingsOf === undefined ? {} : { openings: input.openingsOf(ctx) }),
      ...(input.enabledExtensionsOf === undefined
        ? {}
        : { enabledExtensions: input.enabledExtensionsOf(ctx) }),
      ...(input.systemExtensionsOf === undefined
        ? {}
        : { systemExtensions: input.systemExtensionsOf(ctx) }),
      ...(input.inputArrivalsOf === undefined ? {} : { inputArrivals: input.inputArrivalsOf(ctx) }),
      measure: input.measure ?? agentMeasureOf(ctx),
      deferReception: true,
      ...(input.lostContact === undefined ? {} : { lostContact: input.lostContact }),
    })
  return createAgentHostRowOver(pluginOf, input.asks)
}

export const agentHostRow = createAgentHostRow()
