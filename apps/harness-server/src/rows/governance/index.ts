import {
  permissionDeclarationsOf,
  registerPermissionDeclaration,
  registeredPermissionDeclarations,
  permissionDeclarationsContract,
  type PermissionDeclaration,
} from '../../entry/permission-declarations.ts'
import { Service, type Context } from '@deepseek-ai/cordis'
import { agentDecisionCardsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { z } from 'zod'
import { standingPrincipalRef } from '@omne-harness/identity'
import {
  principalVerifierKey,
  identityGovernanceKey,
  tenantStandingKey,
  standingReservationsKey,
  StandingDestinationResolverService,
  standingDestinationResolverKey,
} from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { fail } from '@omne-harness/operation-result'
import { GovernanceIdSchema } from '@omne-harness/governance-contract'
import {
  assetCategoriesKey,
  assetChangesKey,
  independentSettingsKey,
} from '@omne-harness/assets-cordis-contract'
import { IndependentSettingsService } from '@omne-harness/assets-cordis-contract/cordis'
import { toolCategoryDisplay } from '@omne-harness/tool-contract'
import { createSettingsRegistry } from '@omne-harness/settings'
import {
  storageKey,
  tenantDomainLookupKey,
  tenantDomainsKey,
} from '@omne-harness/sql-contract/cordis'
import { toolToolsPoint } from '@omne-harness/tool-cordis-contract/cordis'
import { toolEffectOf } from '../tool-host/tool-effect.ts'
import { pluginToolsElsewhere } from '../tool-host/tool-elsewhere.ts'
import { toolPortraitOf } from '../tool-host/tool-portrait.ts'
import { toolContributionAuthorityKey } from '@omne-harness/tool-cordis-contract/cordis'
import { officialToolsKey } from '@omne-harness/plugin-official/cordis'
import { defineRow } from '../../row.ts'
import { classify } from '../authorization/principals.ts'
import { monotonicClock } from '../../shutdown.ts'
import { onStopping } from '../../entry/stopping.ts'
import { governanceInstallationPrincipalsKey } from '../../entry/governance-installation-principals.ts'
import { governanceDirectoryPrincipalsKey } from '../../entry/governance-directory-principals.ts'
import { wholeReleaseOf, type ToolRelease } from '../../entry/tool-release.ts'
import { officialTools } from '../../official-declared.ts'
import { TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY } from '../../entry/tenant-domain-scanner.ts'
import { startAndStop } from './start-and-stop.ts'
import { epochMillisOf } from '../../entry/session-clock.ts'
import { instantTextOf } from '../../entry/time.ts'
import { categoryGateTemplatesSchema } from '../../entry/category-gates.ts'
import { productionStorageCatalog } from '../storage/production-catalog.ts'
import {
  SessionPermissionBackendService,
  sessionPermissionBackendKey,
} from './session-permission-backend-service.ts'
import { createToolGovernanceDefinitionSource } from './tool-definition-source.ts'
import { prepareInstalledTenantGovernance } from './tenant-installation.ts'
import { tenantUnitOf } from '../../unit-gate.ts'
import { releaseProviders } from '../../assets/model-providers.ts'
import { createToolAssetCategory } from './tool-assets.ts'
import { officialToolItem, ReleaseOfficialTools } from './official-tools.ts'
import {
  provideTenantIndependentSettings,
  tenantIndependentSettingsKey,
  type TenantIndependentSettingsService,
} from './independent-settings-service.ts'
import { TenantGovernanceHost } from './tenant-host.ts'
import { readSettingsRevision, SETTINGS_REVISION_READ } from './settings-revision.ts'
import type { SettingsRevisions } from './settings-revisions.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { tenantDomainRegistrationKey } from './tenant-domain-registration-service.ts'
import { openOrganizationSettingsSources } from './organization-settings.ts'
import { withUnasked } from '../agent-adoptions/unasked.ts'
import { withRefusals } from './declaration-refusals.ts'
import { unadoptedSchema } from './unadopted.ts'
import { permissionOriginsOf } from './permission-origins.ts'
import { CurrentPermissionService, currentToolPermissionKey } from './current-permission-service.ts'
import {
  provideTenantSettings,
  tenantActingSettingsKey,
  tenantAssetSettingsKey,
  tenantSettingsKey,
  type TenantSettingsServiceOptions,
} from './tenant-settings-service.ts'
import { provideExtensionSources } from './extension-sources.ts'
import { loopExtensionSourcesKey } from '@omne-harness/loop-extension-cordis-contract/cordis'
import { isHitlReservation } from '../tool-hitl/host.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'
import { scopeOfLayer } from '@omne-harness/assets'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { declare } from '@omne-harness/dynamis'
import { pluginOfFiber } from '@omne-harness/plugin-protocol'
import { pluginProvider, settingsPortEntry } from './settings-port.ts'
import { localityKey, type Locality } from '../../locality/index.ts'

const configSchema = z.strictObject({
  deploymentId: GovernanceIdSchema,
  logicalServiceId: GovernanceIdSchema,
  recoveryPagesPerPass: z.number().int().min(1),
  closeTimeoutMs: z.number().int().min(0).max(60_000),
  /** How long a call waits for the process that holds its tenant to open it. */
  holderWaitMs: z.number().int().min(0).max(60_000).default(10_000),
  categoryGates: categoryGateTemplatesSchema.default([]),
  unadopted: unadoptedSchema.prefault({}),
})

/** A plugin declares settings under plugin:<its name> alone; a declaration held by no plugin is the host's. */
function pluginMayProvide(providerId: string, fibers: readonly string[]): boolean {
  const plugins = [...new Set(fibers.flatMap(fiber => pluginOfFiber(fiber) ?? []))]
  return (
    plugins.length === 0 || (plugins.length === 1 && providerId === pluginProvider(plugins[0]!))
  )
}

const tenantScope = (tenant: string) => scopeOfLayer('tenant', tenant)

/** Lends plugins the port settings: each reads the settings it declared, as its tenant set them. */
function lendSettings(
  ctx: Context,
  independent: IndependentSettingsService,
  settings: TenantIndependentSettingsService,
): void {
  const reading = {
    declared: (tenant: string) => independent.view.list(tenant),
    settings: () => settings,
  }
  ;(ctx.get(dynamisKey) as DynamisService).put([settingsPortEntry(reading)])
}

const releasedNames =
  (release: { manifest: { entries: readonly { asset: { name: string } }[] } }) => (name: string) =>
    release.manifest.entries.some(entry => entry.asset.name === name)

function governedOf(ctx: Context, tenantRef: string) {
  return {
    permissionDeclarations: () => permissionDeclarationsOf(ctx, tenantRef),
    permissionDeclared: () => registeredPermissionDeclarations(ctx, tenantRef),
    declarePermission: (declaration: PermissionDeclaration) =>
      registerPermissionDeclaration(ctx, declaration),
    assetsChanged: (listener: () => void) =>
      ctx.assetChanges.subscribe(tenantRef, { changed: listener, closed() {} }),
    releaseProviders,
  }
}

class SessionBackend extends SessionPermissionBackendService {
  readonly basis: SessionPermissionBackendService['basis']
  constructor(ctx: Context, host: TenantGovernanceHost) {
    super(ctx)
    this.basis = async commit => {
      const who = classify(commit.access.principal)
      if (who === null || who.column === 'system') return fail({ kind: 'denied', action: 'change' })
      const tenant = tenantCodec.encode(who.principal.tenant)
      const runtime = tenant.ok ? await host.runtime(tenant.value) : undefined
      return runtime === undefined
        ? fail({
            kind: 'unavailable',
            owner: 'harness.session-permission-write',
            diagnostic: 'the governance runtime of the tenant is unavailable',
          })
        : runtime.sessionPermissionBasis({
            ...commit,
            access: { ...commit.access, principal: who.principal },
          })
    }
  }
}

/** Whether this process runs the tenant-wide work: the process that opened the tenant's governance as its provider. */
/** Declares the permission point and lays out the Tool asset category this release carries. */
function installToolCategory(
  ctx: Context,
  release: Extract<ToolRelease, { kind: 'trusted' }>,
): void {
  const brought = officialTools().map(({ name }) => name)
  ;(ctx.get(dynamisKey) as DynamisService).put([declare(permissionDeclarationsContract)])
  ctx.assetCategories.contribute(
    {
      contract: createToolAssetCategory(release),
      display: toolCategoryDisplay,
      effect: toolEffectOf(ctx, releasedNames(release)),
      portrait: toolPortraitOf(ctx),
      elsewhere: pluginToolsElsewhere(ctx),
    },
    toolToolsPoint,
  )
  ctx.assetCategories.bring(
    toolToolsPoint.name,
    release.manifest.entries
      .filter(({ asset }) => !brought.includes(asset.name))
      .map(officialToolItem),
  )
  new ReleaseOfficialTools(ctx, release)
}

export const governanceUnitsKey = 'governanceUnits'

class GovernanceUnits extends Service {
  static readonly provide = governanceUnitsKey
  private readonly host: TenantGovernanceHost

  constructor(ctx: Context, host: TenantGovernanceHost) {
    super(ctx, GovernanceUnits.provide)
    this.host = host
  }

  /** Opens the tenant's governance here when it is not open yet: provider where the tenant unit was claimed, unknown when it cannot be opened now. */
  async provider(tenantRef: string): Promise<'provider' | 'reader' | 'unknown'> {
    const runtime = await this.host.runtimeOfHeld(tenantRef).catch(() => undefined)
    if (runtime === undefined) return 'unknown'
    return runtime.mode === 'provider' ? 'provider' : 'reader'
  }

  claimed(tenantRef: string): void {
    this.host.claimed(tenantRef)
  }
}

class StandingDestination extends StandingDestinationResolverService {
  readonly seal: StandingDestinationResolverService['seal']
  constructor(ctx: Context, host: TenantGovernanceHost) {
    super(ctx)
    this.seal = reservation =>
      isHitlReservation(reservation)
        ? (toolHitlHolder(ctx).host?.destination.seal(reservation) ??
          Promise.resolve({ kind: 'unavailable', diagnostic: 'the HITL host is not installed' }))
        : host.destination.seal(reservation)
  }
}

function followGovernanceView(
  ctx: Context,
  host: Pick<TenantGovernanceHost, 'refresh' | 'refreshAll'>,
): void {
  ctx.inject([localityKey], function governanceFollowed(child) {
    const locality = child.get(localityKey) as Locality
    child.effect(
      () =>
        locality.view('governance', {
          tenant: tenantRef => host.refresh(tenantRef),
          all: () => host.refreshAll(),
        }).withdraw,
      'governance.followed',
    )
  })
}

function followSettingsRevision(ctx: Context, revisions: SettingsRevisions): void {
  ctx.inject([localityKey], function settingsRevisionFollowed(child) {
    const locality = child.get(localityKey) as Locality
    child.effect(
      () =>
        locality.view('settings-revision', {
          tenant: tenantRef => revisions.refresh(tenantRef),
          all: () => revisions.refreshAll(),
        }).withdraw,
      'settings.revision.followed',
    )
  })
}

export const governanceRow = defineRow({
  row: 'governance',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      governanceUnitsKey,
      sessionPermissionBackendKey,
      standingDestinationResolverKey,
      currentToolPermissionKey,
      tenantSettingsKey,
      tenantAssetSettingsKey,
      tenantActingSettingsKey,
      independentSettingsKey,
      tenantIndependentSettingsKey,
      loopExtensionSourcesKey,
      officialToolsKey,
    ],
    injects: [
      storageKey,
      tenantDomainLookupKey,
      tenantDomainsKey,
      TENANT_DOMAIN_SCANNER_PRINCIPAL_KEY,
      principalVerifierKey,
      identityGovernanceKey,
      tenantStandingKey,
      standingReservationsKey,
      governanceDirectoryPrincipalsKey,
      governanceInstallationPrincipalsKey,
      toolContributionAuthorityKey,
      assetCategoriesKey,
      tenantAssetsKey,
      assetChangesKey,
      dynamisKey,
    ],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx, raw) {
    const config = configSchema.parse(raw)
    const release = wholeReleaseOf(ctx)
    const materials = await productionStorageCatalog(async () => release)
    if (release.kind !== 'trusted') throw new Error('governance Tool release unavailable')
    installToolCategory(ctx, release)
    const categories = ctx.assetCategories.view
    const registry = createSettingsRegistry({ capacity: 1024 })
    ctx.effect(() => () => registry.close(), 'governance.settings-registry.close')
    for (const entry of release.manifest.entries)
      for (const definition of entry.governance.declaration.settings)
        if (registry.registerContribution(definition).kind !== 'registered')
          throw new Error('governance Settings definition registration failed')
    const independent = new IndependentSettingsService(ctx, registry, tenantScope, pluginMayProvide)
    const identity = {
      verifier: ctx.principalVerifier,
      standing: ctx.tenantStanding,
      reservations: ctx.standingReservations,
    }
    const sources = await openOrganizationSettingsSources({ storage: ctx.storage, materials })
    if (sources.kind !== 'created')
      throw new Error('governance organization Settings sources unavailable')
    ctx.effect(() => () => sources.close(), 'governance.settings-sources.close')
    const host = new TenantGovernanceHost({
      domains: ctx.tenantDomainLookup,
      holderWaitMs: config.holderWaitMs,
      registration: () => ctx.get(tenantDomainRegistrationKey),
      report: failure =>
        ctx
          .logger('governance')
          .warn(
            `tenant governance did not open: tenant=${failure.tenantRef} phase=${failure.phase} reason=${failure.reason} failures=${failure.failures}; again in ${failure.againInMs} ms`,
          ),
      prepare(tenantRef, domain) {
        const tenant = tenantCodec.parse(tenantRef)
        const principal = tenant.ok
          ? ctx.governanceDirectoryPrincipals.forTenant(tenant.value)
          : undefined
        const installationPrincipal = tenant.ok
          ? ctx.governanceInstallationPrincipals.forTenant(tenant.value)
          : undefined
        if (!principal || !installationPrincipal)
          throw new Error('governance principal unavailable')
        const scope = {
          tenantRef,
          deploymentId: config.deploymentId,
          logicalServiceId: config.logicalServiceId,
          visibility: { kind: 'tenant' as const, tenantRef },
        }
        return prepareInstalledTenantGovernance({
          installationPrincipal,
          unit: tenantUnitOf(ctx.storage),
          login: () => ctx.identityGovernance,
          release,
          halted: () => host.halted,
          categories,
          tenantAssets: () => ctx.tenantAssets.open(tenantRef),
          isOfficial({ category, name }) {
            const all = ctx.tenantAssets.official()
            if (all === 'unavailable') throw new Error('the official assets cannot be read now')
            return all.some(
              ({ capability }) => capability.category === category && capability.name === name,
            )
          },
          independentSettings: () => independent.view.list(tenantRef),
          warn: message => ctx.logger('governance').warn(message),
          permissionOrigins: () => permissionOriginsOf(ctx),
          ...governedOf(ctx, tenantRef),
          categoryGates: config.categoryGates,
          unadopted: config.unadopted,
          organizationTargets: sources.targets,
          scope,
          domain,
          materials,
          storage: ctx.storage,
          catalogPrincipal: principal,
          destination: 'harness.governance',
          identity,
          registry,
          clock: {
            now: () => epochMillisOf(instantTextOf(ctx, 'governance Settings')),
          },
          cursorLifetimeMs: 60_000,
          grants: [
            {
              principalRef: standingPrincipalRef(principal),
              scope,
              action: 'catalog-management',
              required: [],
            },
          ],
          definitions: createToolGovernanceDefinitionSource(() => release),
          recoveryPagesPerPass: config.recoveryPagesPerPass,
          closeTimeoutMs: config.closeTimeoutMs,
        })
      },
    })
    onStopping(ctx, () => host.waitNoMore())
    new StandingDestination(ctx, host)
    new GovernanceUnits(ctx, host)
    followGovernanceView(ctx, host)
    provideExtensionSources(ctx, tenantRef => host.settings(tenantRef), config.deploymentId)
    new SessionBackend(ctx, host)
    new CurrentPermissionService(ctx, {
      identity: {
        verifier: { verify: input => ctx.principalVerifier.verify(input) },
        standing: { read: input => ctx.tenantStanding.read(input) },
      },
      runtime: tenant => host.runtime(tenant),
    })
    let active = true
    ctx.effect(
      () => () => {
        active = false
      },
      'governance.tenant-settings.active',
    )
    const deploymentRef = config.deploymentId
    lendSettings(ctx, independent, provideTenantIndependentSettings(ctx, { host, deploymentRef }))
    const revisionHandler = materials.readHandlers.find(
      item => item.handler === SETTINGS_REVISION_READ,
    )
    const settingsFace = {
      host,
      scope: config,
      storage: ctx.storage,
      release: () => release,
      declared: (tenantRef: string) => registeredPermissionDeclarations(ctx, tenantRef),
      categoryGates: config.categoryGates,
      identity: {
        verifier: { verify: input => ctx.principalVerifier.verify(input) },
        standing: { read: input => ctx.tenantStanding.read(input) },
      },
      active: () => active,
      cards: () => ctx.get(agentDecisionCardsKey, false),
      readRevision: (tenantRef: string) => readSettingsRevision(ctx, revisionHandler, tenantRef),
    } satisfies TenantSettingsServiceOptions
    const unasked = withUnasked(ctx)
    const refusals = withRefusals(host)
    const named: TenantSettingsServiceOptions['named'] = async (tenant, items) =>
      refusals(tenant, await unasked(tenant, items))
    const revisions = provideTenantSettings(ctx, { ...settingsFace, named })
    ctx.effect(() => () => revisions.close(), 'governance.settings-revisions.close')
    followSettingsRevision(ctx, revisions)
    ctx.effect(
      () => () => host.close(monotonicClock.now() + config.closeTimeoutMs),
      'governance.close',
    )
    return startAndStop(ctx, host, sources)
  },
})
