import type { TenantId } from '@omne-harness/legal-identity'
import type { CatalogReading } from '../governance/catalog-reading.ts'
import {
  comparePageKeys,
  createSettingsSecretItems,
  type SecretCustodyManagement,
  type SettingDefinitions,
  type SettingsAssetQuery,
  type SettingsHoldingRef,
  type SettingsPageRequest,
  type SettingsRange,
  type SettingsRegistrySnapshot,
  type SettingsSecretItems,
} from '@omne-harness/settings'

/** An asset a tenant holds, by its holding, with the settings definition governance installed for it. */
export type DeclaredAsset = Readonly<{
  ref: SettingsHoldingRef
  holdingRef: string
  definition: SettingDefinitions
}>

type Release = Readonly<{
  snapshot(): SettingsRegistrySnapshot
  holdings(asset?: SettingsAssetQuery): readonly SettingsHoldingRef[]
}>

export type TenantSecretsInput = Readonly<{
  release: Release
  custody: SecretCustodyManagement
  custodyOf?(
    tenant: TenantId,
    asset: SettingsAssetQuery | undefined,
    reading?: CatalogReading,
    page?: SettingsPageRequest,
  ): Promise<SecretCustodyManagement | undefined>
  /** What the tenant holds, or what of it is on one page; `unknown` when that cannot be read whole. */
  declared(
    tenant: TenantId,
    reading?: CatalogReading,
    page?: SettingsPageRequest,
  ): Promise<readonly DeclaredAsset[] | 'unknown'>
  /** The one asset the tenant holds under this category and name, read for it alone. */
  declaredAsset(
    tenant: TenantId,
    asset: Readonly<{ category: string; name: string }>,
  ): Promise<DeclaredAsset | undefined | 'unknown'>
}>

function matches(asset: SettingsAssetQuery | undefined, ref: SettingsHoldingRef): boolean {
  return (
    asset === undefined ||
    (asset.name === ref.asset.name &&
      (asset.category === undefined || asset.category === ref.asset.category))
  )
}

/** Whether what the release brings stands on a page, held or not: what is held no more has its secrets still. */
function isWithin(range: SettingsRange | undefined, { asset }: SettingsHoldingRef): boolean {
  if (range === undefined) return true
  const { page, next } = range
  const at = [asset.category, asset.name] as const
  if (page.categories?.includes(asset.category) === false) return false
  if (next !== null && comparePageKeys(at, next) > 0) return false
  if (page.after === null) return true
  const after = comparePageKeys(at, page.after)
  return after > 0 || (after === 0 && page.inclusive === true)
}

// An asset the release knows is answered from the release alone, so its secrets keep their keys.
export function tenantSecretItems(input: TenantSecretsInput) {
  const { release, custody } = input
  const declaredFor = async (
    tenant: TenantId,
    asset: SettingsAssetQuery | undefined,
    reading: CatalogReading | undefined,
    page: SettingsPageRequest | undefined,
  ): Promise<readonly DeclaredAsset[] | 'unknown'> => {
    if (asset?.category === undefined) return input.declared(tenant, reading, page)
    const one = await input.declaredAsset(tenant, { category: asset.category, name: asset.name })
    return one === 'unknown' ? one : one === undefined ? [] : [one]
  }
  return async (
    tenant: TenantId,
    asset: SettingsAssetQuery | undefined,
    reading?: CatalogReading,
    range?: SettingsRange,
  ): Promise<SettingsSecretItems | 'unavailable'> => {
    const currentCustody =
      input.custodyOf === undefined
        ? custody
        : await input.custodyOf(tenant, asset, reading, range?.page)
    if (currentCustody === undefined) return 'unavailable'
    const releaseOnly = createSettingsSecretItems({
      declarations: release,
      custody: currentCustody,
      resolve: query => release.holdings(query),
    })
    if (asset !== undefined && release.holdings(asset).length > 0) return releaseOnly
    const declared = await declaredFor(tenant, asset, reading, range?.page).catch(
      () => 'unknown' as const,
    )
    if (declared === 'unknown') return 'unavailable'
    const own = declared.filter(
      held =>
        release.holdings(held.ref.asset).length === 0 &&
        held.definition.items.some(item => item.sensitivity === 'secret'),
    )
    return createSettingsSecretItems({
      declarations: {
        snapshot: () => {
          const base = release.snapshot()
          return {
            ...base,
            definitions: [...base.definitions, ...own.map(held => held.definition)],
          }
        },
      },
      custody: currentCustody,
      resolve: query => [
        ...release.holdings(query).filter(ref => isWithin(range, ref)),
        ...own.filter(held => matches(query, held.ref)).map(held => held.ref),
      ],
    })
  }
}
