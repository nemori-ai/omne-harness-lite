import { capabilityId, pinBody } from '@omne-harness/assets'
import type { AssetsLocal, AssetsReleaseItem } from '@omne-harness/assets-local'
import type { AssetTarget } from '@omne-harness/settings'
import { canonicalDigest } from '@omne-harness/tool'
import { MODEL_PROVIDER_CATEGORY } from '@omne-harness/model-contract/provider-asset'
import type { ReleaseProvider } from '../../assets/model-providers.ts'
import { withdrawDropped } from './tool-withdrawal.ts'
import {
  preinstalledTarget,
  releaseAssetItem,
  type ReleasePublication,
} from './release-asset-installation.ts'

/** The owner of the source a release provider's holding carries. */
export const MODEL_RELEASE_OWNER = 'harness-server.model-release'

export function releaseProviderPublication(provider: ReleaseProvider): ReleasePublication {
  const identity = capabilityId(MODEL_PROVIDER_CATEGORY, provider.body.name)
  if (!identity.ok) throw new Error(`the provider ${provider.body.name} has no asset identity`)
  const pinned = pinBody({
    identity: identity.id,
    version: provider.version,
    source: MODEL_RELEASE_OWNER,
    body: provider.document,
  })
  const assetRef = `harness.${MODEL_PROVIDER_CATEGORY}.${provider.body.name}`
  return {
    assetRef,
    pinned,
    publicationRef: {
      assetRef,
      category: pinned.identity.category,
      name: pinned.identity.name,
      version: pinned.version,
      source: pinned.source,
      bodyDigest: canonicalDigest(pinned.body).slice(7),
    },
  }
}

export function releaseProviderTarget(name: string, tenantRef: string): AssetTarget {
  return preinstalledTarget(MODEL_PROVIDER_CATEGORY, name, tenantRef)
}

export type ReleaseProviderItem = Readonly<{
  provider: string
  item: AssetsReleaseItem
  target: AssetTarget
}>

export function releaseProviderItems(
  providers: readonly ReleaseProvider[],
  tenantRef: string,
): readonly ReleaseProviderItem[] {
  return providers.map(provider => {
    const target = releaseProviderTarget(provider.body.name, tenantRef)
    return {
      provider: provider.body.name,
      target,
      item: releaseAssetItem({
        publication: releaseProviderPublication(provider),
        target,
        ownerRef: MODEL_RELEASE_OWNER,
        tenantRef,
      }),
    }
  })
}

export async function withdrawDroppedProviders(
  input: Readonly<{
    owner: AssetsLocal
    tenantRef: string
    providers: readonly ReleaseProvider[]
    warn(message: string): void
  }>,
): Promise<void> {
  const current = new Set(input.providers.map(provider => provider.body.name))
  const dropped = { assets: input.owner, tenantRef: input.tenantRef, current }
  if (!(await withdrawDropped({ ...dropped, category: MODEL_PROVIDER_CATEGORY })))
    input.warn('the providers the release no longer brings are not withdrawn yet')
}
