import type { Context } from '@deepseek-ai/cordis'
import { createTestAgentDependencies, type TestAgentControls } from '@omne-harness/agent/testing'
import {
  decodeExecutionAttachmentId,
  type Access,
  type AgentClock,
  type AgentLoopJournal,
} from '@omne-harness/agent-contract'
import { graphLoops, unchosenLoops } from '@omne-harness/agent-contract/testing'
import {
  ActionAdmissionService,
  AgentAccessCheckService,
  AgentAdoptionsService,
  AgentClockService,
  AgentJournalEntriesService,
  AgentJournalService,
  AgentMaterialsService,
  AgentReceivedCommitsService,
  CompactionInputStoreService,
  ContextCompactionService,
  CurrentConditionsService,
  DecisionCardsService,
  ExtensionImplementationsService,
  LoopDefinitionsService,
  LoopGraphsService,
  LoopJournalService,
  RunCancelsService,
  LoopSelectionService,
  MessageHandoffService,
  ModelReceptionTargetsService,
  ModelSelectionService,
  RegisteredReadsService,
  RequestPreparationService,
  agentActionAdmissionKey,
  agentDecisionCardsKey,
  agentExtensionsKey,
  agentReadsKey,
} from '@omne-harness/agent-cordis-contract/cordis'
import { accountCodec, organizationCodec, tenant as tenantOf } from '@omne-harness/legal-identity'
import { ModelRuntimeService } from '@omne-harness/model-cordis-contract/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import type { RowSpec } from '../../../src/loader.ts'
import {
  TenantIndependentSettingsService,
  tenantIndependentSettingsKey,
} from '../../../src/rows/governance/independent-settings-service.ts'
import { defineRow } from '../../../src/row.ts'
import type { EntryObjectModule } from '../../../src/types.ts'
import { declared } from '../session-fixtures/tree.ts'

function parsed<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error('fixture identity text does not parse')
  return result.value
}

export const tenant = tenantOf(
  parsed(organizationCodec.parse(`org_${'0'.repeat(26)}`)),
  parsed(accountCodec.parse(`acc_${'1'.repeat(26)}`)),
)
export const scope = { owner: 'session', record: 'slot-session', revision: '1', digest: 'sha256:s' }
export const definition = {
  owner: 'agents',
  name: 'planner',
  revision: '1',
  digest: 'sha256:first',
}
export const caller: Access<string> = { principal: 'caller-a', tenant }

export const hostConfig = {
  observerBufferBytes: 1024,
  reconciliationDelaysMs: [0],
  reconciliationBatchLimit: 8,
  denialBackoffMs: 0,
  toolConcurrency: 1,
  jointCommits: ['message', 'context-transition', 'custody', 'processed'] as string[],
  coordination: 'coordinated',
  compactionProvider: {
    authority: 'test-compaction',
    adoption: { owner: 'test', name: 'compaction', revision: '1', digest: 'd' },
  },
  loopGuardPolicy: { owner: 'agents', name: 'loop-guard', revision: '1', digest: 'sha256:guard' },
  instanceIdleMs: 60_000,
}

export const INJECTS = [
  'agentJournal',
  'agentJournalEntries',
  'agentMaterials',
  'agentReceivedCommits',
  'agentModelReceptionTargets',
  'agentAccessCheck',
  'agentAdoptions',
  'agentConditions',
  'agentRequests',
  'agentCompaction',
  'agentCompactionInputs',
  'agentModelSelection',
  'agentMessageHandoff',
  'modelRuntime',
  'agentClock',
  'agentLoopJournal',
  'agentLoopSelection',
  'agentLoopDefinitions',
  'agentLoopGraphs',
  'agentRunCancels',
  'agentHostPrincipal',
] as const
export type Inject = (typeof INJECTS)[number]
type ServiceInject = Exclude<Inject, 'agentHostPrincipal'>

type Constructor = new (ctx: Context) => object
const definitions: Readonly<Record<ServiceInject, unknown>> = {
  agentJournal: AgentJournalService,
  agentJournalEntries: AgentJournalEntriesService,
  agentMaterials: AgentMaterialsService,
  agentReceivedCommits: AgentReceivedCommitsService,
  agentModelReceptionTargets: ModelReceptionTargetsService,
  agentAccessCheck: AgentAccessCheckService,
  agentAdoptions: AgentAdoptionsService,
  agentConditions: CurrentConditionsService,
  agentRequests: RequestPreparationService,
  agentCompaction: ContextCompactionService,
  agentCompactionInputs: CompactionInputStoreService,
  agentModelSelection: ModelSelectionService,
  agentMessageHandoff: MessageHandoffService,
  modelRuntime: ModelRuntimeService,
  agentClock: AgentClockService,
  agentLoopJournal: LoopJournalService,
  agentLoopSelection: LoopSelectionService,
  agentLoopDefinitions: LoopDefinitionsService,
  agentLoopGraphs: LoopGraphsService,
  agentRunCancels: RunCancelsService,
}

/** A record the loop engine opens and reads back empty, and never writes to: it runs an execution up to its acceptance. An execution it did not open has no loop record. */
function openingOnly(): AgentLoopJournal<unknown> {
  const evidence = { owner: 'test-loops', record: 'r', revision: '1', digest: 'sha256:r' }
  const attachment = decodeExecutionAttachmentId('loop-attachment')
  if ('failure' in attachment) throw new Error('fixture attachment does not parse')
  const opened = new Set<string>()
  return {
    openLoop: async input => {
      opened.add(input.execution)
      return succeed({
        receipt: {
          operation: input.operation,
          execution: input.execution,
          revision: '1',
          evidence,
          state: 'applied',
        },
        authority: {
          execution: input.execution,
          executionAttachment: attachment.ok,
          instance: input.runtime.instance,
          generation: '1',
          source: evidence,
        },
      }) as never
    },
    appendLoop: async () => fail({ kind: 'unavailable', owner: 'test-loops', diagnostic: 'none' }),
    loadLoop: async input =>
      opened.has(input.execution)
        ? (succeed({
            revision: '1',
            entries: [],
            inputWatermark: evidence,
            effects: [],
            controls: [],
          }) as never)
        : fail({ kind: 'invalid', field: 'execution', reason: 'no loop record' }),
  }
}

const stages = [
  [ExtensionImplementationsService, 'extensions'],
  [DecisionCardsService, 'cards'],
  [ActionAdmissionService, 'admission'],
  [RegisteredReadsService, 'reads'],
] as const

export function principalObject(): EntryObjectModule {
  return {
    name: 'agentHostPrincipal',
    implementation: 'contract-double',
    install(installScope: Context) {
      installScope.provide('agentHostPrincipal', 'agent-host-maintainer')
    },
  }
}

export type HostDoubles = Readonly<{
  spec: RowSpec
  controls: TestAgentControls<string>
  loads: unknown[]
}>

/** `clock`: in place of the one that stands still until a test moves it. */
export function hostDoubles(omit: Inject | null, clock?: AgentClock): HostDoubles {
  const { dependencies, controls } = createTestAgentDependencies<string>({
    journal: {
      coordination: 'coordinated',
      participants: ['message', 'context-transition', 'custody', 'processed'],
      coordinator: { grant: () => true, source: () => true },
    },
    receivingPrincipal: caller.principal,
  })
  controls.access.check.always(input => ({
    kind: 'allowed',
    evidence: { ...scope, record: `access/${input.operation}` },
  }))
  const loads: unknown[] = []
  const loops = graphLoops<string>({})
  const opening = openingOnly()
  const ports: Readonly<Record<ServiceInject, object>> = {
    agentJournal: controls.journal.port,
    agentJournalEntries: controls.journal.provider.entries,
    agentMaterials: controls.materials.port,
    agentReceivedCommits: controls.journal.provider.received ?? {},
    agentModelReceptionTargets: controls.journal.targets,
    agentAccessCheck: controls.access.port,
    agentAdoptions: controls.adoptions.port,
    agentConditions: controls.conditions.port,
    agentRequests: controls.requests.port,
    agentCompaction: dependencies.compaction,
    agentCompactionInputs: dependencies.compactionInputs,
    agentModelSelection: controls.selection.port,
    agentMessageHandoff: controls.handoff.port,
    modelRuntime: dependencies.models,
    agentClock: clock ?? controls.clock.port,
    agentLoopJournal: {
      ...opening,
      loadLoop(input: Parameters<typeof opening.loadLoop>[0]) {
        loads.push(input.principal)
        return opening.loadLoop(input)
      },
    },
    agentLoopSelection: loops.selection,
    agentLoopDefinitions: loops.definitions,
    agentLoopGraphs: loops.graphs,
    agentRunCancels: unchosenLoops<string>().runs,
  }
  const keys = (Object.keys(definitions) as ServiceInject[]).filter(key => key !== omit)
  const stageKeys = [
    agentExtensionsKey,
    agentDecisionCardsKey,
    agentActionAdmissionKey,
    agentReadsKey,
    'toolRuntime',
    tenantIndependentSettingsKey,
  ]
  const spec = declared(
    defineRow({
      row: 'agent-host-doubles',
      implementation: 'contract-double',
      manifest: { provides: [...keys, ...stageKeys], injects: [], sameProviderGroup: null },
      lifecycle: { kind: 'none' },
      plugin: {
        name: 'agent-host-doubles',
        apply(ctx: Context) {
          for (const key of keys) {
            const Definition = definitions[key] as Constructor
            Object.assign(new Definition(ctx), ports[key])
          }
          for (const [Definition, name] of stages)
            Object.assign(new (Definition as unknown as Constructor)(ctx), controls[name].port)
          ctx.provide('toolRuntime', controls.tools.port)
          Object.assign(new (TenantIndependentSettingsService as unknown as Constructor)(ctx), {
            bindingOf: () => ({}),
            read: async () => undefined,
          })
        },
      },
    }),
  )
  return { spec, controls, loads }
}
