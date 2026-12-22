import { capabilityId, pinBody } from '@omne-harness/assets'
import type { AssetsReleaseItem } from '@omne-harness/assets-local'
import { canonicalDigest } from '@omne-harness/tool'
import { preinstalledTarget, releaseAssetItem } from '../governance/release-asset-installation.ts'
import { releaseSearchConfigurations, WEB_SEARCH_CATEGORY } from './category.ts'

export function searchConfigurationItems(tenantRef: string): AssetsReleaseItem[] {
  return releaseSearchConfigurations().map(item => {
    const identity = capabilityId(WEB_SEARCH_CATEGORY, item.name)
    if (!identity.ok) throw new Error('invalid search asset identity')
    const source = 'harness-server.web-search-release'
    const pinned = pinBody({
      identity: identity.id,
      version: item.version,
      source,
      body: item.body,
    })
    const assetRef = `harness.${WEB_SEARCH_CATEGORY}.${item.name}`
    return releaseAssetItem({
      tenantRef,
      ownerRef: source,
      target: preinstalledTarget(WEB_SEARCH_CATEGORY, item.name, tenantRef),
      publication: {
        assetRef,
        pinned,
        publicationRef: {
          assetRef,
          category: WEB_SEARCH_CATEGORY,
          name: item.name,
          version: item.version,
          source,
          bodyDigest: canonicalDigest(item.body).slice(7),
        },
      },
    })
  })
}
