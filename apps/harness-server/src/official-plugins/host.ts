import type { Context } from '@deepseek-ai/cordis'
import { principalVerifierKey } from '@omne-harness/identity/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import type { NotificationSending } from '@omne-harness/notification-contract'
import type { SessionId, SessionOperationId } from '@omne-harness/session-contract'
import {
  sessionCallControlKey,
  sessionWorkPrincipalsKey,
} from '@omne-harness/session-cordis-contract/cordis'
import type { SettingDefinitions } from '@omne-harness/settings'
import {
  combinationManifest,
  manifestDigest,
  type TenantDomainLookup,
  type TenantDomains,
} from '@omne-harness/sql-contract'
import { tenantDomainLookupKey, tenantDomainsKey } from '@omne-harness/sql-contract/cordis'
import { canonicalDigest } from '@omne-harness/tool'
import { encodeToolInvocationRef, type FixedToolRequest } from '@omne-harness/tool-contract'
import type { CallAccess, ToolExecutionScope } from '@omne-harness/tool-contract/provider'
import { invocationSourceIdentities } from '@omne-harness/tool-host-local'
import { officialPrincipalsKey } from '../entry/official-principals.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../entry/tenant-domain-scanner.ts'
import { instantTextOf, runTimeOf } from '../entry/time.ts'
import { localityKey, type Locality } from '../locality/index.ts'
import { tenantIndependentSettingsKey } from '../rows/governance/independent-settings-service.ts'
import { tenantDomainRegistrationKey } from '../rows/governance/tenant-domain-registration-service.ts'
import { conversationOf } from '../rows/notification/conversation.ts'
import { sendAsSource } from '../rows/notification/source-send.ts'
import { workPortOf } from '../rows/session-provider/work-port.ts'
import { productionStorageCatalog } from '../rows/storage/production-catalog.ts'
import { createDomainBindings, type Combination } from '../rows/storage/tenant-bindings.ts'
import {
  SYSTEM_EXTENSIONS_KEY,
  type SystemExtensionProvider,
} from '../rows/system-extensions/index.ts'
import { domainCallerOf } from '../rows/tool-bindings/domain-caller.ts'
import { holdLiveCall } from '../rows/tool-bindings/live-calls.ts'
import { whoAsks } from '../rows/tool-runtime/who-asks.ts'

type Call = CallAccess<unknown> & Readonly<{ request: FixedToolRequest }>
type Given = Readonly<{
  participants: readonly string[]
  report(tenant: string, why: string): void
}>

const localityOf = (ctx: Context) => ctx.get(localityKey) as Locality

/** What an official Plugin with its own storage, its own check and its own words to a session asks of the application, whatever it is about. `name`: the component it acts as. */
export function pluginHost(name: string) {
  async function combinationOf(participants: readonly string[]): Promise<Combination> {
    const catalog = await productionStorageCatalog()
    const manifest = combinationManifest({ catalog, participants: [...participants] })
    if (manifest.kind !== 'manifest') throw new Error(`the ${name} combination is not registrable`)
    const digest = manifestDigest(manifest.manifest)
    return { combinationVersion: `harness-${name}/${digest.slice(0, 16)}`, manifestDigest: digest }
  }

  return {
    whoAsks: (ctx: Context, subject: unknown, tenant: TenantId) =>
      whoAsks(ctx.get(principalVerifierKey, false), subject, tenant),
    system: (ctx: Context) => ctx.get(officialPrincipalsKey)?.of(name),
    workPrincipals: (ctx: Context) => ctx.get(sessionWorkPrincipalsKey, false),
    async settingBasis(
      ctx: Context,
      tenant: string,
      definition: SettingDefinitions,
    ): Promise<unknown> {
      const settings = ctx.get(tenantIndependentSettingsKey, false)
      return settings?.read(tenant, settings.bindingOf(tenant, definition).request)
    },

    storage(ctx: Context, { participants, report }: Given) {
      const directory = ctx.get(tenantDomainsKey) as TenantDomains<unknown>
      const scanner: unknown = ctx.get(TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY)
      return createDomainBindings<string>(
        {
          storage: ctx.storage,
          lookup: ctx.get(tenantDomainLookupKey) as TenantDomainLookup,
          registration: () => ctx.get(tenantDomainRegistrationKey, false),
          combination: () => combinationOf(participants),
          listing: () => directory.enumerate({ principal: scanner }),
          report,
        },
        [...participants],
        text => text,
      )
    },
    tenantJob(ctx: Context, job: string, run: (tenant: string, gained: boolean) => void) {
      const held = localityOf(ctx).job(job, (tenant, reason) => run(tenant, reason === 'gained'))
      ctx.effect(() => () => held.withdraw(), `${job}.tenant-job`)
      return held
    },
    elsewhere(
      ctx: Context,
      { name: signalName, participants }: { name: string; participants: readonly string[] },
      told: (tenant: string) => void,
    ) {
      ctx.effect(() => {
        const signal = localityOf(ctx).signal(signalName, { participants })
        const unsub = signal.subscribe(told)
        return () => {
          unsub()
          signal.withdraw()
        }
      }, signalName)
    },
    clock: (ctx: Context) => ({
      now: () => instantTextOf(ctx, name),
      timers: runTimeOf(ctx),
      wait: (ms: number) => new Promise<void>(resolve => void setTimeout(resolve, ms).unref()),
    }),
    work: (ctx: Context, principal: unknown) => workPortOf(ctx, principal),

    referenceOf({ tenant, call, request }: Call) {
      const { admission } = invocationSourceIdentities(tenant, request.consumer)
      const reference = encodeToolInvocationRef({ tenant, call, admission })
      return 'failure' in reference ? undefined : reference.ok
    },
    async stopCall(
      ctx: Context,
      { tenant, session, reference }: { tenant: TenantId; session: string; reference: string },
    ) {
      const answer = await ctx.get(sessionCallControlKey, false)?.control({
        tenant,
        session: session as SessionId,
        control: `${name}/close/${canonicalDigest(reference)}` as SessionOperationId,
        producer: { kind: 'tool', call: reference },
        intent: 'stop',
      })
      return answer === undefined || 'failure' in answer
        ? ('unknown' as const)
        : ('closed' as const)
    },
    async callerOf(
      ctx: Context,
      { principal, tenant }: Readonly<{ principal: unknown; tenant: TenantId }>,
    ) {
      const who = await domainCallerOf(ctx.get(principalVerifierKey, false), principal, tenant)
      return who === undefined ? undefined : { tenant: who.tenantId, session: who.session }
    },
    holdCall: (ctx: Context, call: CallAccess<unknown>, scope: ToolExecutionScope) =>
      holdLiveCall(ctx, call, scope),
    extend(
      ctx: Context,
      extension: string,
      { members, invoke }: Pick<SystemExtensionProvider, 'members' | 'invoke'>,
    ) {
      ctx[SYSTEM_EXTENSIONS_KEY].contribute({ name: extension, members, invoke })
    },
    conversationOf: (ctx: Context, tenant: string, session: string) =>
      conversationOf(ctx)(tenant, session),
    tell: (sending: NotificationSending | undefined, event: Parameters<typeof sendAsSource>[1]) =>
      sendAsSource(sending, event),
  }
}
