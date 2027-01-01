import { capabilityId } from '@omne-harness/assets'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { Service, type Context, type Plugin } from '@deepseek-ai/cordis'
import { referenceAdmissionCheck } from '@omne-harness/authorization'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { principalVerifierKey, tenantStandingKey } from '@omne-harness/identity/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SecretItemInput, SecretSettings, SecretView } from './ports.ts'
import {
  createSettingsRegistry,
  type SettingsAssetQuery,
  type SettingsHoldingRef,
  type SettingsRegistrySnapshot,
} from '@omne-harness/settings'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { releaseProviders } from '../../assets/model-providers.ts'
import { keysOf, releasedHoldings } from '../../assets/released-assets.ts'
import { officialHolding, toolAsset, type OfficialHolding } from '../../assets/official-holdings.ts'
import { readInstant, runTimeOf } from '../../entry/time.ts'
import { awayTools } from '../../entry/official-tools.ts'
import {
  releaseDefinitionOf,
  releaseOf,
  wholeReleaseOf,
  type ToolRelease,
} from '../../entry/tool-release.ts'
import { defineRow } from '../../row.ts'
import { createSettingsGuard } from '../authorization/settings-access.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { actingAdmit } from '../governance/acting-settings.ts'
import { preinstalledTarget } from '../governance/release-asset-installation.ts'
import { tenantAssetSettingsKey, tenantSettingsKey } from '../governance/tenant-settings-service.ts'
import { boundCustody } from './bound-keys.ts'
import { createSecretSettings } from './secret-settings.ts'
import { tenantSecretItems, type DeclaredAsset, type TenantSecretsInput } from './tenant-secrets.ts'

/** @owner apps/harness-server/src/rows/settings */
export abstract class SettingsSecretItemsService extends Service implements SecretSettings {
  static readonly provide = 'settingsSecretItems'
  constructor(ctx: Context) {
    super(ctx, SettingsSecretItemsService.provide)
  }
  abstract readonly list: SecretSettings['list']
  abstract readonly set: SecretSettings['set']
  abstract readonly describe: SecretSettings['describe']
  abstract readonly clear: SecretSettings['clear']
  /** Whether one secret is set, for whoever may act for the tenant: its state and nothing else. */
  abstract readonly presence: (input: SecretItemInput) => Promise<SecretView['own']>
}
export const settingsSecretItemsKey = SettingsSecretItemsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    settingsSecretItems: SettingsSecretItemsService
  }
}

const LOGGER = 'settings'

class SettingsSecretItemsImpl extends SettingsSecretItemsService {
  readonly list: SecretSettings['list']
  readonly set: SecretSettings['set']
  readonly describe: SecretSettings['describe']
  readonly clear: SecretSettings['clear']
  readonly presence: SettingsSecretItemsService['presence']
  constructor(ctx: Context, delegate: SecretSettings, acting: Pick<SecretSettings, 'describe'>) {
    super(ctx)
    this.presence = input => presenceOf(acting, input)
    const recorded = async <T extends Readonly<{ kind: string }>>(
      tenant: TenantId,
      write: Promise<T>,
    ) => {
      const outcome = await write
      if (outcome.kind === 'written' || outcome.kind === 'unknown')
        await ctx.get(tenantSettingsKey, false)?.noteSecretWrite(tenant)
      return outcome
    }
    this.list = input => delegate.list(input)
    this.set = input => recorded(input.tenant, delegate.set(input))
    this.describe = input => delegate.describe(input)
    this.clear = input => recorded(input.tenant, delegate.clear(input))
  }
}

export async function presenceOf(
  acting: Pick<SecretSettings, 'describe'>,
  input: SecretItemInput,
): Promise<SecretView['own']> {
  try {
    const read = await acting.describe(input)
    return read.kind === 'described' ? read.item.own : 'unreadable'
  } catch {
    return 'unreadable'
  }
}

function identityPorts(ctx: Context) {
  const verifier: PrincipalVerifier = {
    verify: value => {
      const current: PrincipalVerifier | undefined = ctx.get(principalVerifierKey)
      return current === undefined
        ? Promise.resolve({ kind: 'unavailable', diagnostic: 'principal verifier absent' })
        : current.verify(value)
    },
  }
  const standing: TenantStandingSource = {
    read: input => {
      const current: TenantStandingSource | undefined = ctx.get(tenantStandingKey)
      if (current === undefined) throw new Error('tenant standing is not installed')
      return current.read(input)
    },
  }
  return { verifier, standing }
}

type Known =
  | Readonly<{ kind: 'holding'; ref: SettingsHoldingRef }>
  | Readonly<{ kind: 'no-settings' }>
  | Readonly<{ kind: 'refused' }>

type Trusted = Extract<ToolRelease, { kind: 'trusted' }>

type Table = Readonly<{
  generation: string | null
  registry: ReturnType<typeof createSettingsRegistry>
  providers: readonly SettingsHoldingRef[]
  known: Map<string, Known>
}>

function tableOf(release: ToolRelease): Table {
  const declared = releaseProviders().flatMap(provider =>
    provider.holding === null ? [] : [provider.holding],
  )
  declared.push(...releasedHoldings().map(item => item.holding))
  const tools = release.kind === 'trusted' ? release.manifest.entries.length : 0
  const registry = createSettingsRegistry({ capacity: Math.max(1, tools + declared.length) })
  for (const held of declared) {
    const registered = registry.registerContribution(held.definition)
    if (registered.kind !== 'registered')
      throw new Error(`the settings of the release provider ${held.ref.asset.name} are refused`)
  }
  return {
    generation: release.kind === 'trusted' ? release.generation : null,
    registry,
    providers: declared.map(held => held.ref),
    known: new Map(),
  }
}

export function createReleaseSettingsRegistry(ctx: Context) {
  let table = tableOf(wholeReleaseOf(ctx))

  const register = (release: Trusted, name: string): void => {
    const { registry, known } = table
    if (known.has(name)) return
    const definition = releaseDefinitionOf(ctx, name)
    if (definition === undefined) return
    let held: OfficialHolding
    try {
      held = officialHolding(toolAsset(definition))
    } catch {
      held = { kind: 'rejected', reason: 'the asset body could not be read' }
    }
    if (held.kind === 'none') {
      known.set(name, { kind: 'no-settings' })
      return
    }
    const registered =
      held.kind === 'declared' ? registry.registerContribution(held.definition) : held
    if (held.kind === 'declared' && registered.kind === 'registered') {
      known.set(name, { kind: 'holding', ref: held.ref })
      return
    }
    known.set(name, { kind: 'refused' })
    ctx
      .logger(LOGGER)
      .warn(
        'settings of the release tool %s (generation %s) were not registered: %s',
        name,
        release.generation,
        'reason' in registered ? registered.reason : registered.kind,
      )
  }

  const sync = (): void => {
    const current = releaseOf(ctx)
    if (current.kind !== 'trusted') return
    if (current.generation !== table.generation) {
      table.registry.close()
      table = tableOf(wholeReleaseOf(ctx))
    }
    for (const entry of current.manifest.entries) register(current, entry.asset.name)
  }

  const snapshot = (): SettingsRegistrySnapshot => {
    sync()
    return table.registry.snapshot()
  }

  const holdings = (asset?: SettingsAssetQuery): readonly SettingsHoldingRef[] => {
    sync()
    const matches = (ref: SettingsHoldingRef): boolean =>
      asset === undefined ||
      (asset.name === ref.asset.name &&
        (asset.category === undefined || asset.category === ref.asset.category))
    const refs = table.providers.filter(matches)
    for (const [name, entry] of table.known)
      if (entry.kind === 'holding' && matches(entry.ref) && !awayTools(ctx).includes(name))
        refs.push(entry.ref)
    return refs
  }

  return Object.freeze({ snapshot, holdings, close: () => table.registry.close() })
}

/** What the secrets of a tenant are read through; one asset's secrets read that asset alone. */
export function tenantSecretPorts(
  ctx: Context,
): Pick<TenantSecretsInput, 'custodyOf' | 'declared' | 'declaredAsset'> {
  const bindingOf = keysOf(() => ctx.get(assetCategoriesKey, false)?.view)
  type Asset = Readonly<{ category: string; name: string }>

  // What the release installs is a holding of its own: its keys are told by its name, which is the same for every tenant.
  const isBound = ({ ref: { asset }, holdingRef }: Pick<DeclaredAsset, 'ref' | 'holdingRef'>) =>
    asset.category !== undefined &&
    (bindingOf(asset.category) !== undefined ||
      holdingRef !== preinstalledTarget(asset.category, asset.name, '').holdingRef)

  // Only a key bound to other settings of its asset needs them read.
  const readsItems = (category: string) => (bindingOf(category)?.to.length ?? 0) > 0

  async function custodyOfOne(tenant: TenantId, asset: Asset) {
    const settings = ctx.get(tenantAssetSettingsKey, false)
    const items = readsItems(asset.category) ? await settings?.items({ tenant, asset }) : []
    const declared = await settings?.declaredHolding(tenant, asset)
    if (items === undefined || items === 'unknown' || declared === 'unknown') return undefined
    const { holdingRef } = declared ?? {}
    const holdings =
      declared === undefined || holdingRef === undefined
        ? []
        : [
            ...releasedHoldings(asset.category)
              .filter(item => item.name === asset.name)
              .map(item => ({ ref: item.holding.ref, holdingRef })),
            ...[declared].filter(isBound),
          ]
    return boundCustody(ctx.settingsSecretCustody, bindingOf, items, holdings)
  }

  async function custodyOfAll(tenant: TenantId) {
    const settings = ctx.get(tenantAssetSettingsKey, false)
    const declared = await settings?.declared(tenant)
    if (settings === undefined || declared === undefined || declared === 'unknown') return undefined
    const released = releasedHoldings().map(item => item.holding.ref)
    const own = declared.filter(isBound)
    const items = []
    for (const category of new Set(
      [...released, ...own.map(({ ref }) => ref)].flatMap(({ asset }) => asset.category ?? []),
    )) {
      if (!readsItems(category)) continue
      const found = await settings.items({ tenant, category })
      if (found === 'unknown') return undefined
      items.push(...found)
    }
    const encoded = tenantCodec.encode(tenant)
    const assets = encoded.ok
      ? await ctx.get(tenantAssetsKey, false)?.open(encoded.value)
      : undefined
    if (assets === undefined) return undefined
    const holdings: { ref: SettingsHoldingRef; holdingRef: string }[] = [...own]
    for (const ref of released) {
      const capability = capabilityId(ref.asset.category ?? '', ref.asset.name)
      if (!capability.ok) continue
      const held = await assets.readHeldCapability({ capability: capability.id })
      if (held.kind === 'holding' && held.holding.state === 'held')
        holdings.push({ ref, holdingRef: held.holding.holdingRef })
    }
    return boundCustody(ctx.settingsSecretCustody, bindingOf, items, holdings)
  }

  return {
    custodyOf: async (tenant, asset) => {
      if (asset?.category === undefined) return custodyOfAll(tenant)
      const { category, name } = asset
      return custodyOfOne(tenant, { category, name })
    },
    declared: async tenant => {
      const declared = await ctx.get(tenantAssetSettingsKey, false)?.declared(tenant)
      return declared ?? 'unknown'
    },
    declaredAsset: async (tenant, asset) => {
      const settings = ctx.get(tenantAssetSettingsKey, false)
      return settings === undefined ? 'unknown' : settings.declaredHolding(tenant, asset)
    },
  }
}

const plugin: Plugin.Object = {
  name: 'settings',
  inject: [settingsSecretCustodyKey],
  apply(ctx: Context) {
    const registry = createReleaseSettingsRegistry(ctx)
    ctx.effect(() => () => registry.close(), 'settings.registry')
    let active = true
    ctx.effect(
      () => () => {
        active = false
      },
      'settings.active',
    )
    const items = tenantSecretItems({
      release: registry,
      custody: ctx.settingsSecretCustody,
      ...tenantSecretPorts(ctx),
    })
    const { verifier, standing } = identityPorts(ctx)
    const admission = referenceAdmissionCheck({ verifier, standing, permits: null })
    const guard = createSettingsGuard(() => (active ? admission : undefined))
    const now = () => readInstant(runTimeOf(ctx))
    const acts = actingAdmit({ verifier, standing }, () => active)
    new SettingsSecretItemsImpl(
      ctx,
      createSecretSettings({ items, qualify: input => guard.qualify(input), now }),
      createSecretSettings({ items, qualify: async input => ({ kind: await acts(input) }), now }),
    )
  },
}

export const settingsRow = defineRow({
  row: 'settings',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [settingsSecretItemsKey],
    injects: [settingsSecretCustodyKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
