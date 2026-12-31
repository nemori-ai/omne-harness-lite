import type { Context } from '@deepseek-ai/cordis'
import { createChangeFeed, type ChangeFeed } from '@omne-harness/access-cordis-contract'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { canonicalDigest } from '@omne-harness/canonical-json'
import { tenantCodec } from '@omne-harness/legal-identity'
import { createLongRunCheck } from '@omne-harness/long-run-check'
import {
  longRunReconcilingKey,
  longRunsKey,
  longRunTellingKey,
} from '@omne-harness/long-run-cordis-contract/cordis'
import { longRunInputSources } from '@omne-harness/long-run-session'
import { attachLongRun, bindLongRun } from '@omne-harness/long-run-tools'
import {
  NOTIFICATION_SOURCES_POINT,
  putSource,
} from '@omne-harness/notification-cordis-contract/cordis'
import {
  officialPlugin,
  officialToolsKey,
  type BindOfficialTool,
  type OfficialItem,
  type OfficialPlugin,
} from '@omne-harness/plugin-official/cordis'
import {
  runtimeContextTenantBlocksKey,
  TENANT_BLOCKS_POINT,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import {
  SESSION_CONTEXT_BLOCKS_POINT,
  SESSION_INPUT_SOURCES_POINT,
  sessionContextBlocksKey,
  sessionInputSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { mountLongRunAccess } from './access.ts'
import { longRunConfigSchema } from './config.ts'
import { longRunCore, type Jobs } from './core.ts'
import { LONG_RUN_COMPONENT, longRunDeclares, TOOLS_POINT } from './declares.ts'
import type { LongRunHost } from './host.ts'
import { LONG_RUN_STUCK } from './notices.ts'
import { longRunBlocks, longRunConditions, OPEN_LINES_NEED, openLines } from './standing.ts'

export type { Call, LongRunHost, StuckEvent, WhoAsks } from './host.ts'

const CHECK = 'long-run-check'
const JOB = 'long-run'
const PROTOCOL = 'long-run/v1'
const PROTOCOLS_POINT = 'access.protocols'

/** Where the code of a member is: every one of them is made by this module. */
const here = { module: 'dist/cordis.js', export: 'longRunPlugin' } as const
type Put = Extract<OfficialItem, { put: unknown }>['put']
const member = (
  point: string,
  key: string,
  put: Put,
  more: Partial<Pick<OfficialItem, 'id' | 'needs' | 'supplies'>> = {},
): OfficialItem => ({ point, key, ...here, put, ...more })

/** The agent is the verified session of the call: the book it writes in is that conversation's. */
const bindCall =
  (host: LongRunHost): BindOfficialTool =>
  (ctx, call, scope) => {
    const tenant = tenantCodec.encode(call.tenant)
    const bound = bindLongRun({
      tenant: tenant.ok ? tenant.value : '',
      call: host.releasedBy(call),
      reference: host.referenceOf(call),
      longRuns: () => ctx.get(longRunsKey, false),
      async context() {
        const who = await host.callerOf(ctx, call)
        if (who === undefined) return undefined
        return { caller: { tenant: who.tenant, subject: call.principal }, session: who.session }
      },
      now: host.clock(ctx).now,
    })
    return host.holdCall(ctx, call, attachLongRun(scope, bound))
  }

const lineNeeds = [runtimeContextTenantBlocksKey]
/** A list of works is two entries on its point: the block, and the binding that says which need it answers. */
const listMembers = [
  member(
    TENANT_BLOCKS_POINT,
    OPEN_LINES_NEED,
    ctx => ctx.runtimeContextTenantBlocks.register({ blocks: openLines(ctx).blocks ?? [] }),
    { needs: lineNeeds, supplies: [OPEN_LINES_NEED] },
  ),
  member(
    TENANT_BLOCKS_POINT,
    OPEN_LINES_NEED,
    ctx => ctx.runtimeContextTenantBlocks.register({ needs: openLines(ctx).needs ?? [] }),
    { id: `need:${OPEN_LINES_NEED}`, needs: lineNeeds },
  ),
]
const conditionMembers = Object.entries(longRunConditions).map(([key, item]): OfficialItem => ({
  point: 'harness.command-conditions',
  key,
  ...here,
  make: () => ({ digest: canonicalDigest(item), item }),
}))
const sourceMembers = longRunInputSources(LONG_RUN_COMPONENT).map(source =>
  member(
    SESSION_INPUT_SOURCES_POINT,
    source.name,
    ctx => ctx.sessionInputSources.register(source),
    { needs: [sessionInputSourcesKey] },
  ),
)
const blockMembers = (['asked', 'open'] as const).map(name =>
  member(
    SESSION_CONTEXT_BLOCKS_POINT,
    `long-run.${name}`,
    ctx => ctx.sessionContextBlocks.register(`long-run.${name}`, sharedOf(ctx).blocks[name]),
    { needs: [sessionContextBlocksKey] },
  ),
)
type Shared = Readonly<{
  blocks: ReturnType<typeof longRunBlocks>
  jobs: Jobs
  changes: ChangeFeed
}>
const shared = new WeakMap<object, Shared>()
/** What the members of one tree have in common: both blocks are made of one read, the provider asks the job the member put, and whoever watches a book hears of it from the provider. */
function sharedOf(ctx: Context): Shared {
  const held = shared.get(ctx.root)
  if (held !== undefined) return held
  const made = {
    blocks: longRunBlocks(ctx.root),
    jobs: { owns: async () => false },
    changes: createChangeFeed(),
  }
  shared.set(ctx.root, made)
  return made
}

function checkOf(ctx: Context, host: LongRunHost) {
  return createLongRunCheck<unknown>({
    telling: () => ctx.get(longRunTellingKey, false),
    async sessionOf(principal, tenant) {
      const who = await host.whoAsks(ctx, principal, tenant)
      if (who.kind === 'unavailable') return 'unavailable'
      return who.kind === 'session' ? who.session : null
    },
  })
}

/** Long runs as one official Plugin: a person lets a conversation have a book, the agent keeps it, and the system goes through it before the work ends. `host` answers what no public service gives. */
export const longRunPlugin = (host: LongRunHost): OfficialPlugin =>
  officialPlugin({
    name: 'long-run',
    summary:
      'Long runs: a book of what a person asked in one conversation, kept through compactions and handoffs, and gone through before the work ends.',
    root: new URL('../', import.meta.url),
    needs: host.needs,
    declares: longRunDeclares,
    ui: { module: '@omne-harness/long-run-ui', protocol: PROTOCOL, point: PROTOCOLS_POINT },
    Config: longRunConfigSchema as never,
    inside: [longRunCore(host, sharedOf)],
    members: [
      member(TOOLS_POINT, 'LongRun', ctx => ctx.officialTools.bring('LongRun', bindCall(host)), {
        needs: [officialToolsKey, longRunsKey],
      }),
      member(
        PROTOCOLS_POINT,
        PROTOCOL,
        ctx => {
          mountLongRunAccess(ctx, host, sharedOf(ctx).changes)
        },
        { needs: [accessRegistryKey] },
      ),
      member('harness.system-extensions', CHECK, ctx =>
        host.extend(ctx, CHECK, checkOf(ctx, host)),
      ),
      member(NOTIFICATION_SOURCES_POINT, LONG_RUN_STUCK.name, ctx =>
        putSource(ctx, LONG_RUN_STUCK),
      ),
      member('work-unit.tenant-jobs', JOB, ctx => {
        const job = host.tenantJob(ctx, JOB, tenant => {
          void ctx.get(longRunReconcilingKey, false)?.reconcile(tenant)
        })
        const { jobs } = sharedOf(ctx)
        ctx.effect(() => {
          jobs.owns = tenant => job.owns(tenant)
          return () => {
            jobs.owns = async () => false
          }
        }, 'long-run.job')
      }),
      ...blockMembers,
      ...sourceMembers,
      ...listMembers,
      ...conditionMembers,
    ],
  })
