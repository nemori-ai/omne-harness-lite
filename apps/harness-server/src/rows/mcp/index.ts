import type { Context, Plugin } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { z } from 'zod'
import { assetCategoriesKey, assetChangesKey } from '@omne-harness/assets-cordis-contract'
import type { SecretBindingKey } from '@omne-harness/settings'
import { createMcpEntrySource } from '@omne-harness/mcp-bridge'
import {
  mcpCategoryDisplay,
  mcpEndpointBodyContract,
  isMillis,
  gatesOfEndpointBody,
  mcpEndpointGates,
  type ActionDiscovery,
  type ActionInvoker,
  type EndpointStatus,
  type Millis,
} from '@omne-harness/mcp-contract'
import type {
  AdoptionView,
  CredentialUse,
  UseEligibility,
} from '@omne-harness/mcp-contract/provider'
import {
  AdoptionViewService,
  CredentialUseService,
  mcpCredentialUseKey,
  mcpActionDiscoveryKey,
  mcpActionInvokerKey,
  mcpAdoptionViewKey,
  mcpContinuationRecordsKey,
  mcpEndpointsPoint,
  mcpEndpointStatusKey,
  mcpTaskWatchKey,
  mcpGrantConnectorKey,
  mcpCallbackReceiverKey,
  mcpEndpointConnectKey,
  mcpHoldingRowsKey,
  mcpUseEligibilityKey,
  UseEligibilityService,
} from '@omne-harness/mcp-cordis-contract/cordis'
import { createMcpPlugin } from '@omne-harness/mcp-host-local/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import { PLUGIN_CATEGORY } from '@omne-harness/plugin-host-local'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { encodeInstant } from '@omne-harness/utc-instant'
import {
  toolEntrySourcesKey,
  type ToolEntrySourcesService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { gatedCategoryContract } from '../../entry/category-gates.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { OUTBOUND_GATE_KEY } from '../../outbound-gate.ts'
import { defineRow } from '../../row.ts'
import { provideResidentEndpoints, residentEndpointsKey } from './resident-endpoints.ts'
import {
  tenantAssetSettingsKey,
  type TenantAssetSettingsService,
} from '../governance/tenant-settings-service.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { CREDENTIAL_ITEM, createCredentialUse, credentialKey } from './credential.ts'
import { endpointGovernance, placedOf, placedSecretKey } from './placed-governed.ts'
import { isNotificationAdapter, principalKey } from './principal-key.ts'
import { mcpSkillSourcePlugin } from './skill-source.ts'
import {
  createEndpointAdoption,
  createEndpointEligibility,
  heldEndpointRefs,
  MCP_CATEGORY,
  programCallsOpen,
  type EndpointFacts,
  type EndpointSettingRead,
} from './endpoints.ts'
import { keptAdoption, keptSettings, type AdoptionStamp, type HeldRefs } from './kept-adoption.ts'
import { placedEndpoints, placedSettingsKey } from './placed.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { createOutputCheck } from './output-check.ts'
import {
  McpMemberLookService,
  mcpMemberLook,
  mcpMemberLookKey,
  mcpMemberRefresh,
  type MemberSources,
} from './member-look.ts'
import { troublesOnHolder } from './troubles.ts'
import { domainCallerOf } from '../tool-bindings/domain-caller.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { mcpPersonAsk } from './person.ts'
import { mcpExemplar } from './exemplar.ts'
import { mountMcpOAuth } from './oauth.ts'
import { lookPortEntry, type GateLevel } from './look-port.ts'
import { placedHeldOf } from './plugin-clients.ts'
import { sweepingRemoved } from './removed-holdings.ts'
import { mountMcpTasks } from './tasks.ts'

const positive = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER)

export const mcpRowConfig = z.strictObject({
  core: z.strictObject({
    maxListingPages: positive,
    maxActions: positive,
    instructionsByteLimit: positive,
    maxLongRequests: positive,
    taskWatch: z.strictObject({ pollFloorMs: positive, backoffCapMs: positive }),
    events: z.strictObject({
      maxEvents: positive,
      maxAgeMs: positive,
      pollFloorMs: positive,
      backoffCapMs: positive,
    }),
    clientInfo: z.strictObject({ name: z.string().min(1), version: z.string().min(1) }),
  }),
  oauth: z.strictObject({
    callbackPort: z.number().int().min(1).max(65_535),
    pendingMs: positive,
    refreshLeadMs: positive,
    requestMs: positive,
    metadataDocument: z.string().url().nullable(),
  }),
  bridge: z.strictObject({
    acquireWaitMs: positive,
    resultMaxBytes: positive,
    connectBoundMs: positive.refine(isMillis),
    maxInputRounds: positive,
  }),
  look: z
    .strictObject({ everyMs: positive, timeoutMs: positive.max(29_999) })
    .default({ everyMs: 5_000, timeoutMs: 20_000 }),
})

const UNKNOWN = { kind: 'unknown' } as const

// The settings of one endpoint are read for it alone, and kept for it until the stamp moves.
function factsOf(ctx: Context, stamp: AdoptionStamp): EndpointFacts {
  const layersOf = askerLayersOf(ctx, MCP_CATEGORY)
  return {
    async assets(tenantRef) {
      const service = ctx.get(tenantAssetsKey, false)
      const opened = await service?.open(tenantRef)
      if (service === undefined || opened !== undefined) return opened
      return (await service.standing(tenantRef)) === 'unregistered' ? 'none' : undefined
    },
    placed: (tenant, one) => placedEndpoints(ctx, layersOf, tenant, one),
    settings: keptSettings(async (tenant, endpoint) => {
      const service = ctx.get(tenantAssetSettingsKey, false)
      if (service === undefined) return 'unknown'
      const views =
        placedOf(endpoint) === undefined
          ? await service.items({ tenant, asset: { category: MCP_CATEGORY, name: endpoint } })
          : await service.items({ tenant, independent: true })
      if (views === 'unknown') return 'unknown'
      const items = new Map<string, EndpointSettingRead>()
      for (const view of views) {
        const key = view.owner.kind === 'asset' ? view.owner.name : placedSettingsKey(view.owner)
        if (key === endpoint) for (const [item, read] of readOf(view)) items.set(item, read)
      }
      return items
    }, stamp),
    credential: (tenant, endpoint) => presenceOf(ctx, credentialKey(tenant, endpoint)),
    async placedCredential(tenant, holding) {
      const key = placedSecretKey(tenant, holding, CREDENTIAL_ITEM)
      return key === undefined
        ? succeed({ bound: false, revision: 'unbound' })
        : presenceOf(ctx, key)
    },
  }
}

type View = Exclude<Awaited<ReturnType<TenantAssetSettingsService['items']>>, 'unknown'>[number]

function readOf(view: View): readonly (readonly [string, EndpointSettingRead])[] {
  const { revision } = view
  if (view.kind === 'ordinary') {
    const { value } = view.effective
    return [
      [
        view.item,
        value.kind === 'set'
          ? { kind: 'set', value: value.value, revision }
          : { kind: 'unset', revision },
      ],
    ]
  }
  return view.kind === 'secret' ? [[view.item, { kind: 'secret', revision }]] : []
}

async function presenceOf(ctx: Context, key: SecretBindingKey) {
  const custody = ctx.get(settingsSecretCustodyKey, false)
  if (custody === undefined) return fail('unknown' as const)
  const presence = custody.describe(key)
  if (presence === 'denied' || presence === 'unavailable') return fail('unknown' as const)
  if (presence.kind === 'unbound') return succeed({ bound: false, revision: 'unbound' })
  return succeed({
    bound: presence.life !== 'revoked',
    revision: `${presence.life}/${presence.configuredAt === null ? '' : encodeInstant(presence.configuredAt)}`,
  })
}

// What a tenant adopted may have changed when its assets changed or a setting of it was written.
function stampOf(ctx: Context): AdoptionStamp {
  const changed = new Map<string, number>()
  const watched = new Set<string>()
  const moved = (tenantRef: string) => changed.set(tenantRef, (changed.get(tenantRef) ?? 0) + 1)
  return (tenant, tenantRef) => {
    const changes = ctx.get(assetChangesKey, false)
    const settings = ctx.get(tenantAssetSettingsKey, false)
    if (changes === undefined || settings === undefined) return undefined
    if (!watched.has(tenantRef)) {
      watched.add(tenantRef)
      const stop = changes.subscribe(tenantRef, {
        changed: () => moved(tenantRef),
        closed() {
          watched.delete(tenantRef)
          moved(tenantRef)
        },
      })
      ctx.effect(() => stop, 'mcp.adoption-watch')
    }
    return `${String(changed.get(tenantRef) ?? 0)}/${settings.revision(tenant) ?? ''}`
  }
}

class Adoption extends AdoptionViewService<unknown, unknown> {
  private readonly view: AdoptionView<unknown, unknown>
  constructor(ctx: Context, view: AdoptionView<unknown, unknown>) {
    super(ctx)
    this.view = view
  }
  endpoints(...args: Parameters<AdoptionView<unknown, unknown>['endpoints']>) {
    return this.view.endpoints(...args)
  }
  endpoint(...args: Parameters<AdoptionView<unknown, unknown>['endpoint']>) {
    return this.view.endpoint(...args)
  }
}

class Eligibility extends UseEligibilityService<unknown> {
  private readonly port: UseEligibility<unknown>
  constructor(ctx: Context, port: UseEligibility<unknown>) {
    super(ctx)
    this.port = port
  }
  check(...args: Parameters<UseEligibility<unknown>['check']>) {
    return this.port.check(...args)
  }
}

class Credentials extends CredentialUseService<unknown> {
  readonly acquire: CredentialUse<unknown>['acquire']
  constructor(ctx: Context, port: CredentialUse<unknown>) {
    super(ctx)
    this.acquire = (...args) => port.acquire(...args)
  }
}

type Discovery = Pick<ActionDiscovery<unknown>, 'current' | 'refresh'>
type Invoker = Pick<
  ActionInvoker<unknown>,
  'invoke' | 'cancelTask' | 'continueWithInput' | 'taskResult' | 'provideTaskInput'
>

// The services of MCP are read at each call: while they are away the answer is `unknown`, not a throw.
function discoveryOf(ctx: Context): Discovery {
  const service = () => ctx.get(mcpActionDiscoveryKey, false) as Discovery | undefined
  return {
    current: async (...args) => (await service()?.current(...args)) ?? fail(UNKNOWN),
    refresh: async (...args) => (await service()?.refresh(...args)) ?? fail(UNKNOWN),
  }
}

function invokerOf(ctx: Context): Invoker {
  const service = () => ctx.get(mcpActionInvokerKey, false) as Invoker | undefined
  return {
    invoke: async (...args) =>
      (await service()?.invoke(...args)) ?? { kind: 'not-sent', reason: UNKNOWN },
    cancelTask: async (...args) => (await service()?.cancelTask(...args)) ?? fail(UNKNOWN),
    continueWithInput: async (...args) =>
      (await service()?.continueWithInput(...args)) ?? { kind: 'not-sent', reason: UNKNOWN },
    taskResult: async (...args) => (await service()?.taskResult(...args)) ?? fail(UNKNOWN),
    provideTaskInput: async (...args) =>
      (await service()?.provideTaskInput(...args)) ?? fail(UNKNOWN),
  }
}

/** How the person set one permission of a plugin the tenant holds: only automatic lets a call go out with nobody to ask. */
async function pluginGateLevel(
  ctx: Context,
  tenant: TenantId,
  plugin: string,
  gate: string,
): Promise<GateLevel> {
  const service = ctx.get(tenantAssetSettingsKey, false)
  const asset = { category: PLUGIN_CATEGORY, name: plugin }
  const views = (await service?.items({ tenant, asset })) ?? 'unknown'
  const view = views === 'unknown' ? undefined : views.find(each => each.item === gate)
  if (view?.kind !== 'permission') return 'unknown'
  if (view.effective.kind !== 'value') return 'deny'
  const { value } = view.effective
  return value === 'auto' || value === 'ask' || value === 'deny' ? value : 'unknown'
}

const mcpPlugin: Plugin.Object = {
  name: 'mcp',
  inject: [
    tenantAssetsKey,
    assetCategoriesKey,
    toolEntrySourcesKey,
    TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
    dynamisKey,
    OUTBOUND_GATE_KEY,
  ],
  Config: mcpRowConfig,
  apply(ctx: Context, raw: unknown) {
    const config = mcpRowConfig.parse(raw)
    ctx.assetCategories.contribute(
      {
        contract: gatedCategoryContract(
          mcpEndpointBodyContract(),
          { ...mcpEndpointGates, gates: [...mcpEndpointGates.gates] },
          gatesOfEndpointBody,
        ),
        display: mcpCategoryDisplay,
        brings: 'source',
      },
      mcpEndpointsPoint,
    )
    const stamp = stampOf(ctx)
    const facts = factsOf(ctx, stamp)
    const grants = mountMcpOAuth(ctx, config.oauth)
    const held: HeldRefs = sweepingRemoved(
      tenant => heldEndpointRefs(facts, tenant),
      () => ctx.get(mcpHoldingRowsKey, false),
      key => grants.disconnect(key),
      placedHeldOf(ctx),
    )
    const adoption = new Adoption(ctx, keptAdoption(createEndpointAdoption(facts), held, stamp))
    new Eligibility(ctx, createEndpointEligibility(facts, isNotificationAdapter))
    new Credentials(
      ctx,
      createCredentialUse(
        () => ctx.get(settingsSecretCustodyKey, false),
        (key, target) => grants.acquire(key, target, AbortSignal.timeout(config.oauth.requestMs)),
        (tenant, holding) => placedSecretKey(tenant, holding, CREDENTIAL_ITEM),
      ),
    )
    const { pendingMs, requestMs, metadataDocument } = config.oauth
    ctx.plugin(createMcpPlugin({ principalKey, checkOutput: createOutputCheck() }), {
      ...config.core,
      oauth: { pendingMs, requestMs, metadataDocument },
    })
    const sources = ctx.get(toolEntrySourcesKey) as ToolEntrySourcesService<
      unknown,
      ToolMessageContentBlock
    >
    const source = createMcpEntrySource<unknown>({
      endpoints: asker => held(asker.tenant),
      discovery: discoveryOf(ctx),
      invoker: invokerOf(ctx),
      programmable: (asker, ref) => programCallsOpen(facts, asker.tenant, ref.name),
      governedBy: endpointGovernance(() => adoption),
      principalKey,
      shape: {
        resultContract: createToolMessageResultCodec(config.bridge.resultMaxBytes).adoption,
      },
      resultMaxBytes: config.bridge.resultMaxBytes,
      acquireWaitMs: config.bridge.acquireWaitMs,
      connectBound: config.bridge.connectBoundMs as Millis,
      asking: {
        person: mcpPersonAsk,
        continuations: () => ctx.get(mcpContinuationRecordsKey, false),
        maxInputRounds: config.bridge.maxInputRounds,
        followTasks: true,
      },
    })
    sources.contribute(source)
    const memberSources: MemberSources = {
      held,
      programmable: (tenant, endpoint) => programCallsOpen(facts, tenant, endpoint),
      discovery: () =>
        ctx.get(mcpActionDiscoveryKey, false) as ActionDiscovery<unknown> | undefined,
      // An asker that is no agent of a session is the person acting for the tenant.
      person: async (asker, tenant) =>
        (await domainCallerOf(toolRuntimeHolder(ctx).verifier(), asker.principal, tenant)) ===
        undefined,
      troubles: troublesOnHolder(ctx),
      connectBound: config.bridge.connectBoundMs as Millis,
      async connection(access, ref) {
        const status = ctx.get(mcpEndpointStatusKey, false) as
          | EndpointStatus<unknown, unknown>
          | undefined
        const seen = await status?.inspect(access, ref)
        return seen !== undefined && 'ok' in seen ? seen.ok.connection : undefined
      },
    }
    new McpMemberLookService(ctx, mcpMemberLook(memberSources), mcpMemberRefresh(memberSources))
    ctx.plugin(
      mcpSkillSourcePlugin({
        endpoints: asker => held(asker.tenant),
        acquireWaitMs: config.bridge.acquireWaitMs,
        connectBound: config.bridge.connectBoundMs as Millis,
      }),
    )
    provideResidentEndpoints(ctx, (access, name) => source.named(access, name))
    ;(ctx.get(dynamisKey) as DynamisService).put([
      mcpExemplar,
      lookPortEntry({
        adoption: () => ctx.get(mcpAdoptionViewKey, false),
        level: (tenant, plugin, gate) => pluginGateLevel(ctx, tenant, plugin, gate),
        discovery: discoveryOf(ctx),
        invoker: invokerOf(ctx),
        connectBound: config.bridge.connectBoundMs as Millis,
        maxBytes: config.bridge.resultMaxBytes,
        ...config.look,
      }),
    ])
    mountMcpTasks(ctx, config.bridge.connectBoundMs as Millis)
  },
}

/** MCP in the release: the category with its gate, the core, the two answers it asks for, and the bridge to tools. */
export const mcpRow = defineRow({
  row: 'mcp',
  implementation: 'real',
  swap: { way: 'restart', why: 'its callback receiver holds a listening port' },
  manifest: {
    provides: [
      mcpActionDiscoveryKey,
      mcpActionInvokerKey,
      mcpEndpointStatusKey,
      mcpAdoptionViewKey,
      mcpUseEligibilityKey,
      mcpCredentialUseKey,
      mcpTaskWatchKey,
      mcpGrantConnectorKey,
      mcpCallbackReceiverKey,
      mcpEndpointConnectKey,
      residentEndpointsKey,
      mcpMemberLookKey,
    ],
    injects: [
      tenantAssetsKey,
      assetCategoriesKey,
      toolEntrySourcesKey,
      TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
      dynamisKey,
      OUTBOUND_GATE_KEY,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: mcpPlugin,
})
