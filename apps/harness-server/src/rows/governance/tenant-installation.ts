import { capabilityId, officialAssetRef, type CategoryView } from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import type { GovernanceDefinitionSource } from '@omne-harness/governance-contract'
import type { GovernanceAdmissionGrant } from '@omne-harness/governance-local'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import { organizationCodec } from '@omne-harness/legal-identity'
import type {
  AssetTarget,
  SettingDefinitions,
  SettingsBasis,
  SettingsFailure,
} from '@omne-harness/settings'
import { createStandaloneSettingsOwner } from '@omne-harness/settings-local'
import type { ReadUnavailableReason } from '@omne-harness/sql-contract'
import type { CategoryGateTemplate } from '../../entry/category-gates.ts'
import type { PermissionDeclaration } from '../../entry/permission-declarations.ts'
import type { ToolRelease } from '../../entry/tool-release.ts'
import type { TenantUnitGate } from '../../unit-gate.ts'
import { createCategoryCapabilities } from './category-capabilities.ts'
import { itemsOf, MAX_SCOPE_LEASES } from './category-registration.ts'
import { governedCapture, governedTargets } from './governed-capture.ts'
import { releaseToolTargets } from './tool-installation-assets.ts'
import type { UnadoptedLimit } from './unadopted.ts'
import { independentTargetsOf } from './independent-settings.ts'
import { governanceStorageCombinations } from './storage-combinations.ts'
import { GOVERNANCE_PROJECTION_READ } from './storage-materials.ts'
import {
  installToolGovernance,
  toolInstallationGrants,
  type ToolInstallationResult,
} from './tool-installation.ts'
import { RELEASED_CATEGORIES } from '../../assets/released-assets.ts'
import { previousDeclarations } from './earlier-declarations.ts'
import { settingsSettling, type SeenUnsettled } from './settings-settling.ts'
import { releaseProviderItems, withdrawDroppedProviders } from './release-provider-installation.ts'
import type { ReleaseProvider } from '../../assets/model-providers.ts'
import type {
  TenantAssetsAccess,
  TenantGovernanceAssembly,
  TenantGovernanceMode,
  TenantSettingsAccess,
} from './tenant-runtime.ts'
import { prepareTenantGovernanceWithSettings } from './tenant-settings.ts'

export type InstalledTenantOptions = Omit<
  Parameters<typeof prepareTenantGovernanceWithSettings>[0],
  'capture'
> & {
  categoryGates?: readonly CategoryGateTemplate[]
  unadopted?: UnadoptedLimit
  declarePermission?(declaration: PermissionDeclaration): () => void
  assetsChanged?(listener: () => void): () => void
  installationPrincipal: ActingForTenantPrincipal
  release: Extract<ToolRelease, { kind: 'trusted' }>
  /** True once the row stops: an opening in hand takes up no other tool. */
  halted?: (() => boolean) | undefined
  organizationTargets: ReturnType<typeof createStandaloneSettingsOwner>
  categories: Pick<CategoryView, 'list' | 'lookup' | 'describe'>
  tenantAssets(): Promise<AssetsLocal | undefined>
  isOfficial(asset: Readonly<{ category: string; name: string }>): boolean
  independentSettings(): readonly SettingDefinitions[]
  /** The model providers the release brings; each is installed into the tenant when it opens. */
  releaseProviders?(): readonly ReleaseProvider[]
  /** The tenant unit of this process; absent when nothing holds tenant units and this process installs. */
  unit?: TenantUnitGate | undefined
  warn(message: string): void
}

type Installation = Parameters<typeof installToolGovernance>[0]

async function releaseAssetItems(
  options: InstalledTenantOptions,
  assets: AssetsLocal,
): Promise<Pick<Installation, 'extraAssetItems' | 'optionalAssetItems'>> {
  const tenantRef = options.scope.tenantRef
  const providers = options.releaseProviders?.()
  if (providers !== undefined)
    await withdrawDroppedProviders({ owner: assets, tenantRef, providers, warn: options.warn })
  return {
    optionalAssetItems: releaseProviderItems(providers ?? [], tenantRef).map(({ item }) => item),
    extraAssetItems: RELEASED_CATEGORIES.flatMap(({ category, items }) =>
      options.categories.lookup(category, tenantRef) === undefined ? [] : items(tenantRef),
    ),
  }
}

// A catalog that could not be read names the closed reason the store gave, never its diagnostic.
function faultOf(
  { phase, reason }: Extract<ToolInstallationResult, { kind: 'unavailable' }>,
  refusal: ReadUnavailableReason | null,
): string {
  const why = reason ?? (phase === 'catalog' ? refusal : null)
  return `tool installation ${phase}${why === null ? '' : ` (${why})`}`
}

function eitherSource(
  first: GovernanceDefinitionSource,
  second: GovernanceDefinitionSource,
): GovernanceDefinitionSource {
  return {
    async resolve(identity) {
      const found = await first.resolve(identity)
      return found.kind === 'unavailable' ? second.resolve(identity) : found
    },
  }
}

type Created = Extract<Awaited<ReturnType<TenantGovernanceAssembly['open']>>, { kind: 'created' }>

const UNIT_UNASKED = {
  kind: 'unavailable',
  owner: 'harness.tenant-governance',
  phase: 'unit',
  reason: 'the tenant unit could not be asked',
} as const

/** Whether this process runs the tenant-wide work, asked once per opening; a unit that could not be asked gives no mode and is asked again at the next. */
function claimedMode(unit: TenantUnitGate | undefined, tenantRef: string) {
  let claiming: ReturnType<TenantUnitGate['hold']> | undefined
  return async (): Promise<TenantGovernanceMode | undefined> => {
    claiming ??= unit === undefined ? Promise.resolve({ kind: 'held' }) : unit.hold(tenantRef)
    const claim = await claiming
    if (claim.kind === 'unavailable') return undefined
    return claim.kind === 'held' ? 'provider' : 'reader'
  }
}

async function heldTarget(
  options: InstalledTenantOptions,
  { category, name }: Readonly<{ category: string; name: string }>,
): Promise<AssetTarget | undefined> {
  const assets = await options.tenantAssets()
  const capability = capabilityId(category, name)
  if (assets === undefined) throw new Error('the local assets of the tenant are unavailable')
  if (!capability.ok) return undefined
  const read = await assets.readHeldCapability({ capability: capability.id })
  if (read.kind === 'absent') return undefined
  if (read.kind !== 'holding') throw new Error(`the holding cannot be read: ${read.reason}`)
  return read.holding.state === 'held'
    ? { kind: 'asset', holdingRef: read.holding.holdingRef, scopeRef: read.holding.scopeRef }
    : undefined
}

async function heldTargets(
  options: InstalledTenantOptions,
  capture: ReturnType<typeof governedCapture>,
): Promise<readonly AssetTarget[] | 'unknown'> {
  const { excluded } = capture()
  const held = await (await options.tenantAssets())?.heldDeclaring()
  if (held?.kind !== 'held') return 'unknown'
  return held.items.flatMap(({ category, holdingRef }) =>
    excluded.includes(category)
      ? []
      : [{ kind: 'asset' as const, holdingRef, scopeRef: options.scope.tenantRef }],
  )
}

function bringingHoldings(options: InstalledTenantOptions) {
  return {
    async of(asset: Readonly<{ category: string; name: string }>) {
      const held = await heldTarget(options, asset)
      if (held !== undefined) return held.holdingRef
      return options.isOfficial(asset) ? officialAssetRef(asset.category, asset.name) : undefined
    },
    async isRemoved(holdingRef: string) {
      const assets = await options.tenantAssets()
      if (assets === undefined) throw new Error('the local assets of the tenant are unavailable')
      const read = await assets.readHolding({ holdingRef, scopeRef: options.scope.tenantRef })
      if (read.kind === 'rejected') throw new Error(`the holding cannot be read: ${read.reason}`)
      return read.kind === 'holding' && read.holding.state === 'removed'
    },
  }
}

function holdingsOf(options: InstalledTenantOptions): TenantAssetsAccess {
  return {
    async readHolding(input) {
      const assets = await options.tenantAssets()
      return assets === undefined
        ? { kind: 'rejected', reason: 'unavailable' }
        : assets.readHolding(input)
    },
    async readHeldCapability(input) {
      const assets = await options.tenantAssets()
      return assets === undefined
        ? { kind: 'rejected', reason: 'unavailable' }
        : assets.readHeldCapability(input)
    },
  }
}

type Assembly = ReturnType<typeof prepareTenantGovernanceWithSettings>

const seenUnsettled = (read: SettingsBasis | SettingsFailure): readonly SeenUnsettled[] =>
  'kind' in read
    ? []
    : read.views.flatMap(view =>
        view.target.kind === 'asset' &&
        view.state === undefined &&
        view.unsettled.reason === 'definition_changed'
          ? [
              {
                target: view.target,
                declared: view.definitionRef,
                revision: view.unsettled.stored.revision,
              },
            ]
          : [],
      )

function settingsThrough(
  options: Pick<InstalledTenantOptions, 'independentSettings'>,
  {
    assembly,
    independentTargets,
    held,
  }: Readonly<{
    assembly: Pick<Assembly, 'readSettings' | 'settings'>
    independentTargets: ReturnType<typeof independentTargetsOf>
    held: ReturnType<typeof settingsSettling>
  }>,
): Pick<TenantSettingsAccess, 'read' | 'layersOf' | 'settle'> {
  return {
    async read(request) {
      await independentTargets.ensure(options.independentSettings())
      const targets = await Promise.all(request.targets.map(independentTargets.current))
      const first = await assembly.readSettings({ ...request, targets })
      return (await held.settleFor(seenUnsettled(first)))
        ? assembly.readSettings({ ...request, targets })
        : first
    },
    async layersOf(target) {
      if (target.kind === 'independent')
        await independentTargets.ensure(options.independentSettings())
      return assembly.settings.layersOf(await independentTargets.current(target))
    },
    settle: async target => held.settle(await independentTargets.current(target)),
  }
}

const capabilitiesOf = (options: InstalledTenantOptions, organizationId: string) => {
  return createCategoryCapabilities({
    templates: options.categoryGates ?? [],
    scope: options.scope,
    domain: options.domain,
    storage: options.storage,
    read: options.materials.readHandlers.find(item => item.handler === GOVERNANCE_PROJECTION_READ),
    principal: options.installationPrincipal,
    organizationId,
    organizationTargets: options.organizationTargets,
    declare: options.declarePermission ?? (() => () => {}),
    heldAt: named => heldTarget(options, named),
    warn: options.warn,
    tools: {
      leases: options.release.manifest.entries.length,
      items: options.release.manifest.entries.reduce(
        (sum, entry) => sum + itemsOf(entry.governance.declaration),
        0,
      ),
    },
    titleOf: category => {
      const listed = options.categories.describe(category, options.scope.tenantRef)
      return listed !== undefined && 'display' in listed ? listed.display.title : category
    },
    ...(options.unadopted === undefined ? {} : { unadopted: options.unadopted }),
  })
}

export function prepareInstalledTenantGovernance(input: InstalledTenantOptions) {
  const options = {
    ...input,
    scope: structuredClone(input.scope),
    domain: structuredClone(input.domain),
  }
  const given = input.grants
  const grants: () => readonly GovernanceAdmissionGrant[] =
    typeof given === 'function' ? given : () => given
  const organization = organizationCodec.encode(options.installationPrincipal.tenant.organization)
  if (!organization.ok) throw new Error('governance organization unavailable')
  const capture = governedCapture(options.categories, options.scope.tenantRef)
  const capabilities = capabilitiesOf(options, organization.value)
  const { releaseSettings, ...assembly } = prepareTenantGovernanceWithSettings({
    ...options,
    capture,
    governed: governedTargets(() =>
      [
        ...releaseToolTargets(options.release, options.scope.tenantRef),
        ...capabilities.targets(),
      ].slice(0, MAX_SCOPE_LEASES),
    ),
    holder: async () => options.unit?.holder(options.scope.tenantRef),
    openMode: () => modeOf(),
    permissionRelease: () => options.release,
    definitions: eitherSource(options.definitions, capabilities.definitions),
    grants: () => [
      ...grants(),
      ...toolInstallationGrants({
        principal: options.installationPrincipal,
        scope: options.scope,
        release: options.release,
        owners: capabilities.owners(),
      }),
    ],
  })
  const { participants: _participants, ...targetsRegistration } = governanceStorageCombinations(
    options.materials,
  ).independentTargets
  const targetsOwner = createStandaloneSettingsOwner({
    storage: options.storage,
    domain: options.domain,
    ...targetsRegistration,
  })
  const independentTargets = independentTargetsOf({
    owner: targetsOwner,
    tenantRef: options.scope.tenantRef,
    releaseSettings,
    holdings: bringingHoldings(options),
    warn: options.warn,
  })
  const held = settingsSettling({
    releaseSettings,
    previous: previousDeclarations({ assets: options.tenantAssets, targets: targetsOwner }),
    held: () => heldTargets(options, capture),
    tenantRef: options.scope.tenantRef,
    warn: options.warn,
  })
  const modeOf = claimedMode(options.unit, options.scope.tenantRef)
  async function installRelease(runtime: Created): Promise<string | undefined> {
    try {
      const assets = await options.tenantAssets()
      if (assets === undefined) throw new Error('the local assets of the tenant are unavailable')
      const releaseItems = await releaseAssetItems(options, assets)
      const installed = await installToolGovernance({
        principal: options.installationPrincipal,
        scope: options.scope,
        epoch: runtime.epoch,
        release: options.release,
        ...releaseItems,
        halted: options.halted,
        service: runtime.service,
        assets,
        organizationTargets: options.organizationTargets,
        settleSettings: held.pass,
        warn: options.warn,
        adoptCollection: tools =>
          capabilities.open({
            epoch: runtime.epoch,
            service: runtime.service,
            tools,
            readRefusal: runtime.readRefusal,
          }),
      })
      if (installed.kind === 'installed') return undefined
      return faultOf(installed, runtime.readRefusal())
    } catch {
      return 'tool installation threw'
    }
  }
  async function open(): ReturnType<TenantGovernanceAssembly['open']> {
    const mode = await modeOf()
    if (mode === undefined) {
      await targetsOwner.close()
      return UNIT_UNASKED
    }
    const runtime = await assembly.open(mode)
    if (runtime.kind !== 'created') {
      await targetsOwner.close()
      return runtime
    }
    const moved = () => {
      capabilities.changed()
      independentTargets.changed()
      if (mode === 'provider') held.changed()
    }
    const unsubscribe = options.assetsChanged?.(moved) ?? (() => {})
    independentTargets.changed()
    const closeRuntime = runtime.close
    async function close() {
      unsubscribe()
      capabilities.close()
      await Promise.all([capabilities.settled(), held.close()])
      const result = await closeRuntime()
      if (result.kind === 'closed') await targetsOwner.close()
      return result
    }
    // A reader installs nothing and declares all the same: admission is judged in the process a session runs in.
    if (mode === 'reader') await capabilities.follow()
    const fault = mode === 'provider' ? await installRelease(runtime) : undefined
    if (fault !== undefined) await close()
    return fault === undefined
      ? { ...runtime, close, declarationState: capabilities.stateOf }
      : {
          kind: 'unavailable',
          owner: 'harness.tenant-governance',
          phase: 'installation',
          reason: fault,
          close,
        }
  }
  let opening: ReturnType<typeof open> | undefined
  const through = settingsThrough(options, { assembly, independentTargets, held })
  return {
    ...assembly,
    readSettings: through.read,
    settings: {
      ...assembly.settings,
      ...through,
      refusalOf: capabilities.refusalOf,
      refusalNow: capabilities.refusalNow,
    },
    assets: holdingsOf(options),
    open: () => (opening ??= open()),
  }
}
