import type { Context } from '@deepseek-ai/cordis'
import { agentBodyContract } from '@omne-harness/agent-contract'
import { agentDefinitionsPoint } from '@omne-harness/agent-cordis-contract/cordis'
import { createChangeFeed, type ChangeFeed } from '@omne-harness/access-cordis-contract'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import {
  ASSET_CATEGORIES_POINT,
  assetCategoriesKey,
  independentSettingsKey,
} from '@omne-harness/assets-cordis-contract'
import { INDEPENDENT_SETTINGS_POINT } from '@omne-harness/assets-cordis-contract/cordis'
import { canonicalDigest } from '@omne-harness/canonical-json'
import {
  IM_ACCOUNT_CATEGORY,
  IM_PROVIDERS_POINT,
  imAccountBodyContract,
  imAccountDisplay,
  imAccountsPoint,
} from '@omne-harness/im-cordis-contract'
import { imExchangesKey } from '@omne-harness/im-cordis-contract/cordis'
import { imInputSources } from '@omne-harness/im-session'
import { createSlackProvider } from '@omne-harness/im-slack'
import { attachIm, bindIm, lendIm } from '@omne-harness/im-tools'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  NOTIFICATION_SOURCES_POINT,
  putSource,
} from '@omne-harness/notification-cordis-contract/cordis'
import {
  officialPlugin,
  officialToolsKey,
  type BindOfficialTool,
  type LendOfficialTool,
  type OfficialItem,
  type OfficialPlugin,
} from '@omne-harness/plugin-official/cordis'
import {
  runtimeContextTenantBlocksKey,
  TENANT_BLOCKS_POINT,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  SESSION_INPUT_SOURCES_POINT,
  sessionInputSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { settingsKeyOf } from '@omne-harness/settings'
import { skillBodyContract } from '@omne-harness/skill-contract'
import { skillSkillsPoint } from '@omne-harness/skill-cordis-contract/cordis'
import { mountImAccess } from './access.ts'
import { imConfigSchema, type ImConfig } from './config.ts'
import { imCore } from './core.ts'
import { IM_COMPONENT, imDeclares, TOOLS_POINT } from './declares.ts'
import { houseExemplar, providerForm } from './guests.ts'
import { createHolding, type Holding } from './holding.ts'
import type { ImHost } from './host.ts'
import { REPLY_AGENT } from './opens.ts'
import { IM_NOTICES } from './notices.ts'
import { imSettings } from './settings.ts'
import {
  ANSWERING_NEED,
  answeringSessions,
  ASKED_NEED,
  askedSessions,
  DRAFTS_NEED,
  draftsOnlySessions,
  imConditions,
  WORKING_NEED,
  workingSessions,
} from './standing.ts'

export type { Call, ImEvent, ImHost } from './host.ts'

const JOB = 'im'
const PROTOCOL = 'im/v1'
const CONNECT_SKILL = 'connect-im'
const PROTOCOLS_POINT = 'access.protocols'

/** Where the code of a member is: every one of them is made by this module. */
const here = { module: 'dist/cordis.js', export: 'imPlugin' } as const
type Put = Extract<OfficialItem, { put: unknown }>['put']
const member = (
  point: string,
  key: string,
  put: Put,
  more: Partial<Pick<OfficialItem, 'id' | 'needs' | 'supplies'>> = {},
): OfficialItem => ({ point, key, ...here, put, ...more })

const imIn = (ctx: Context) => () => ctx.get(imExchangesKey, false)?.exchanges
/** The agent is the verified session of the call: what it says is said for that conversation. */
const bindCall =
  (host: ImHost): BindOfficialTool =>
  (ctx, call, scope) => {
    const tenant = tenantCodec.encode(call.tenant)
    const bound = bindIm({
      tenant: tenant.ok ? tenant.value : '',
      call: host.referenceOf(call),
      im: imIn(ctx),
      context: () => host.callerOf(ctx, call),
    })
    return host.holdCall(ctx, call, attachIm(scope, bound))
  }
const lendCard =
  (host: ImHost): LendOfficialTool =>
  (ctx, { principal, tenant, signal }) => {
    const text = tenantCodec.encode(tenant)
    if (!text.ok) return () => undefined
    const session = async () => (await host.callerOf(ctx, { principal, tenant }))?.session
    return lendIm(signal, { tenant: text.value, im: imIn(ctx), session })
  }

const lineNeeds = [runtimeContextTenantBlocksKey]
/** A list of works is two entries on its point: the block, and the binding that says which need it answers. */
const listMembers = (
  [
    [ASKED_NEED, askedSessions],
    [ANSWERING_NEED, answeringSessions],
    [DRAFTS_NEED, draftsOnlySessions],
    [WORKING_NEED, workingSessions],
  ] as const
).flatMap(([need, list]) => [
  member(
    TENANT_BLOCKS_POINT,
    need,
    ctx => ctx.runtimeContextTenantBlocks.register({ blocks: list(ctx).blocks ?? [] }),
    { needs: lineNeeds, supplies: [need] },
  ),
  member(
    TENANT_BLOCKS_POINT,
    need,
    ctx => ctx.runtimeContextTenantBlocks.register({ needs: list(ctx).needs ?? [] }),
    { id: `need:${need}`, needs: lineNeeds },
  ),
])
const conditionMembers = Object.entries(imConditions).map(([key, item]): OfficialItem => ({
  point: 'harness.command-conditions',
  key,
  ...here,
  make: () => ({ digest: canonicalDigest(item), item }),
}))

type Shared = Readonly<{ holding: Holding; changes: ChangeFeed }>
const shared = new WeakMap<object, Shared>()
/** What the members of one tree have in common: the job says which tenants this process holds and the provider hears for them, and whoever watches hears of a change from the provider. */
function sharedOf(ctx: Context): Shared {
  const held = shared.get(ctx.root)
  if (held !== undefined) return held
  const made = { holding: createHolding(), changes: createChangeFeed() }
  shared.set(ctx.root, made)
  return made
}

const sourceMembers = imInputSources(IM_COMPONENT).map(source =>
  member(
    SESSION_INPUT_SOURCES_POINT,
    source.name,
    ctx => ctx.sessionInputSources.register(source),
    { needs: [sessionInputSourcesKey] },
  ),
)
const slackMember: OfficialItem = {
  point: IM_PROVIDERS_POINT,
  key: 'slack',
  ...here,
  make(_ctx, config) {
    const { slack } = config as ImConfig
    return { digest: canonicalDigest(slack), item: createSlackProvider(slack) }
  },
}
/** A tenant is linked while this process holds it: from being given it until it is let go, not found out by looking. */
const jobMember: OfficialItem = {
  point: 'work-unit.tenant-jobs',
  key: JOB,
  ...here,
  make(ctx) {
    const { holding } = sharedOf(ctx)
    const start = (tenant: TenantId) => {
      const text = tenantCodec.encode(tenant)
      return text.ok ? holding.start(text.value) : () => {}
    }
    return { digest: JOB, item: { key: JOB, start } }
  },
}

/** Talks on the IM of a company as one official Plugin: the person links it once, the agent asks colleagues, and what they say comes back to the conversation that asked. `host` answers what no public service gives. */
export const imPlugin = (host: ImHost): OfficialPlugin =>
  officialPlugin({
    name: 'im',
    summary:
      'Company IM: the agent asks colleagues for the person, their answers come back to the conversation that asked, and the person can take a talk over at any time.',
    root: new URL('../', import.meta.url),
    needs: host.needs,
    declares: imDeclares,
    ui: { module: '@omne-harness/im-ui', protocol: PROTOCOL, point: PROTOCOLS_POINT },
    Config: imConfigSchema as never,
    inside: [imCore(host, sharedOf)],
    members: [
      {
        point: agentDefinitionsPoint.name,
        key: REPLY_AGENT,
        directory: `agents/${REPLY_AGENT}`,
        contract: agentBodyContract(),
      },
      member(
        TOOLS_POINT,
        'IM',
        ctx => ctx.officialTools.bring('IM', bindCall(host), lendCard(host)),
        {
          needs: [officialToolsKey, imExchangesKey],
        },
      ),
      member(
        ASSET_CATEGORIES_POINT,
        IM_ACCOUNT_CATEGORY,
        ctx =>
          ctx.assetCategories.contribute(
            { contract: imAccountBodyContract(), display: imAccountDisplay },
            imAccountsPoint,
          ),
        { needs: [assetCategoriesKey] },
      ),
      providerForm(ctx => host.system(ctx)),
      slackMember,
      houseExemplar,
      {
        point: skillSkillsPoint.name,
        key: CONNECT_SKILL,
        directory: `skills/${CONNECT_SKILL}`,
        contract: skillBodyContract(),
      },
      member(PROTOCOLS_POINT, PROTOCOL, ctx => mountImAccess(ctx, host, sharedOf(ctx).changes), {
        needs: [accessRegistryKey],
      }),
      member(NOTIFICATION_SOURCES_POINT, IM_NOTICES.name, ctx => putSource(ctx, IM_NOTICES)),
      jobMember,
      member(
        INDEPENDENT_SETTINGS_POINT,
        settingsKeyOf(imSettings),
        ctx => ctx.independentSettings.contribute(imSettings),
        { needs: [independentSettingsKey] },
      ),
      ...sourceMembers,
      ...listMembers,
      ...conditionMembers,
    ],
  })
