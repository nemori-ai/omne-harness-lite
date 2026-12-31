import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { independentSettingsKey } from '@omne-harness/assets-cordis-contract'
import { INDEPENDENT_SETTINGS_POINT } from '@omne-harness/assets-cordis-contract/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { canonicalDigest } from '@omne-harness/canonical-json'
import type { Context } from '@deepseek-ai/cordis'
import { createGoalCheck } from '@omne-harness/goal-check'
import { createGoalCommandSource, GOAL_COMMAND_SOURCE } from '@omne-harness/goal-command'
import {
  goalCheckingKey,
  goalReconcilingKey,
  goalsKey,
} from '@omne-harness/goal-cordis-contract/cordis'
import { goalJudgeSettings } from '@omne-harness/goal-local'
import { createGoalAims } from '@omne-harness/goal-schedule'
import { goalInputSources } from '@omne-harness/goal-session'
import {
  NOTIFICATION_SOURCES_POINT,
  putSource,
} from '@omne-harness/notification-cordis-contract/cordis'
import {
  officialPlugin,
  officialToolsKey,
  type OfficialItem,
  type OfficialPlugin,
} from '@omne-harness/plugin-official/cordis'
import {
  runtimeContextTenantBlocksKey,
  TENANT_BLOCKS_POINT,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { putAims, SCHEDULE_AIMS_POINT } from '@omne-harness/schedule-cordis-contract/cordis'
import {
  DRIVEN_WORK_NEED,
  SESSION_CONTEXT_BLOCKS_POINT,
  SESSION_INPUT_SOURCES_POINT,
  sessionContextBlocksKey,
  sessionInputSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { settingsKeyOf } from '@omne-harness/settings'
import { ENTRY_SOURCES_POINT } from '@omne-harness/slash-command-contract'
import {
  commandEntrySourcesKey,
  type CommandEntrySourcesService,
} from '@omne-harness/slash-command-cordis-contract/cordis'
import { mountGoalAccess } from './access.ts'
import { checkSubject } from './check-subject.ts'
import { goalClosuresSide } from './closure-sink.ts'
import { GOAL_CLOSURES } from './closure-source.ts'
import { goalConfigSchema, type GoalConfig } from './config.ts'
import { goalCore } from './core.ts'
import { goalDecisionsSide } from './decisions-side.ts'
import { GOAL_COMPONENT, goalDeclares, TOOLS_POINT } from './declares.ts'
import type { GoalHost } from './host.ts'
import { examinationOf } from './judging.ts'
import { goalPartsKey, GoalPartsService } from './parts.ts'
import { goalSessionSide } from './session-side.ts'
import { drivenWork, EXAMINING_NEED, examiningWork, goalBlock, goalConditions } from './standing.ts'
import { bindGoalCall } from './tool.ts'

export type { GoalConfigInput } from './config.ts'
export type { AgentNow, GoalHost, ModesAsked, WhoAsks } from './host.ts'

const CONDITIONS_POINT = 'harness.command-conditions'
const PROTOCOL = 'goal/v1'
const PROTOCOLS_POINT = 'access.protocols'
const CHECK = 'goal-check'

/** Where the code of a member is: every one of them is made by this module. */
const here = { module: 'dist/cordis.js', export: 'goalPlugin' } as const
type Put = Extract<OfficialItem, { put: unknown }>['put']
const member = (
  point: string,
  key: string,
  put: Put,
  more: Partial<Pick<OfficialItem, 'id' | 'needs' | 'supplies'>> = {},
): OfficialItem => ({ point, key, ...here, put, ...more })

const lists = [
  { key: 'goal.driven-work', need: DRIVEN_WORK_NEED, of: drivenWork },
  { key: 'goal.examining-work', need: EXAMINING_NEED, of: examiningWork },
] as const

/** A list of works is two entries on its point: the block, and the binding that says which need it answers. */
const listMembers = lists.flatMap(({ key, need, of }) => {
  const needs = [runtimeContextTenantBlocksKey, goalPartsKey]
  return [
    member(
      TENANT_BLOCKS_POINT,
      key,
      ctx => ctx.runtimeContextTenantBlocks.register({ blocks: of(ctx).blocks ?? [] }),
      { needs, supplies: [need] },
    ),
    member(
      TENANT_BLOCKS_POINT,
      key,
      ctx => ctx.runtimeContextTenantBlocks.register({ needs: of(ctx).needs ?? [] }),
      { id: `need:${need}`, needs },
    ),
  ]
})

const conditionMembers = (['goal-settable', 'examining', 'working'] as const).map(
  (key): OfficialItem => ({
    point: CONDITIONS_POINT,
    key,
    ...here,
    make: (_ctx, config) => {
      const item = goalConditions((config as GoalConfig).agentSets)[key]
      return { digest: canonicalDigest(item), item }
    },
  }),
)

const sourceMembers = goalInputSources(GOAL_COMPONENT).map(source =>
  member(
    SESSION_INPUT_SOURCES_POINT,
    source.name,
    ctx => ctx.sessionInputSources.register(source),
    { needs: [sessionInputSourcesKey] },
  ),
)

function checkOf(ctx: Context, host: GoalHost) {
  return createGoalCheck<unknown>({
    checking: () => ctx.get(goalCheckingKey, false),
    async sessionOf(principal, tenant) {
      const who = await host.whoAsks(ctx, principal, tenant)
      if (who.kind === 'unavailable') return 'unavailable'
      return who.kind === 'session' ? who.session : null
    },
    callerOf: (principal, tenant) => ({ tenant, subject: checkSubject(principal) }),
  })
}

/** Goals as one official Plugin: a goal is set in a session, worked on, judged, and settled. `host` answers what no public service gives. */
export const goalPlugin = (host: GoalHost): OfficialPlugin =>
  officialPlugin({
    name: 'goal',
    summary:
      'Goals of a session: what must be done, in a form that can be checked, and the judging that says when it is.',
    root: new URL('../', import.meta.url),
    needs: host.needs,
    declares: goalDeclares,
    ui: { module: '@omne-harness/goal-ui', protocol: PROTOCOL, point: PROTOCOLS_POINT },
    Config: goalConfigSchema as never,
    inside: [
      GoalPartsService,
      goalSessionSide(host),
      goalDecisionsSide(host),
      goalClosuresSide(host),
      goalCore(host),
    ],
    members: [
      {
        point: agentDefinitionsPoint.name,
        key: 'examiner',
        directory: 'agents/examiner',
        contract: agentBodyContract(),
      },
      member(TOOLS_POINT, 'Goal', ctx => ctx.officialTools.bring('Goal', bindGoalCall(host)), {
        needs: [officialToolsKey, goalsKey],
      }),
      member(
        ENTRY_SOURCES_POINT,
        GOAL_COMMAND_SOURCE,
        (ctx, config) =>
          (ctx.get(commandEntrySourcesKey) as CommandEntrySourcesService<unknown>).contribute(
            createGoalCommandSource((config as GoalConfig).commandPrompt),
            { official: true },
          ),
        { needs: [commandEntrySourcesKey] },
      ),
      member(PROTOCOLS_POINT, PROTOCOL, ctx => mountGoalAccess(ctx, host), {
        needs: [accessRegistryKey, goalPartsKey],
      }),
      member('harness.system-extensions', CHECK, ctx =>
        host.extend(ctx, CHECK, checkOf(ctx, host)),
      ),
      member(
        INDEPENDENT_SETTINGS_POINT,
        settingsKeyOf(goalJudgeSettings),
        ctx => ctx.independentSettings.contribute(goalJudgeSettings),
        { needs: [independentSettingsKey] },
      ),
      member(NOTIFICATION_SOURCES_POINT, GOAL_CLOSURES.name, ctx => putSource(ctx, GOAL_CLOSURES)),
      member(
        'work-unit.tenant-jobs',
        'goal',
        ctx => {
          const run = (tenant: string, gained: boolean) => {
            const goals = ctx.get(goalReconcilingKey, false)
            void goals?.reconcile(tenant)
            if (gained) void goals?.look(tenant)
          }
          ctx.goalParts.mount({ job: host.tenantJob(ctx, 'goal', run) })
        },
        { needs: [goalPartsKey] },
      ),
      member(SCHEDULE_AIMS_POINT, '', (ctx, config) => {
        const rules = examinationOf(ctx, host, config as GoalConfig)
        putAims(ctx, createGoalAims({ goals: () => ctx.get(goalsKey, false), rules }))
      }),
      member(
        SESSION_CONTEXT_BLOCKS_POINT,
        'goal.examining',
        ctx => ctx.sessionContextBlocks.register('goal.examining', goalBlock(ctx, host)),
        { needs: [sessionContextBlocksKey] },
      ),
      ...sourceMembers,
      ...listMembers,
      ...conditionMembers,
    ],
  })
