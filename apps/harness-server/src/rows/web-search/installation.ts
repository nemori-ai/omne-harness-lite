import { capabilityId, pinBody } from '@omne-harness/assets'
import type { AssetsLocal } from '@omne-harness/assets-local'
import { canonicalDigest } from '@omne-harness/tool'
import {
  installReleaseAsset,
  preinstalledTarget,
} from '../governance/release-asset-installation.ts'
import { releaseSearchConfigurations, WEB_SEARCH_CATEGORY } from './category.ts'
export async function installSearchConfigurations(
  owner: AssetsLocal,
  tenantRef: string,
): Promise<void> {
  for (const item of releaseSearchConfigurations()) {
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
    const result = await installReleaseAsset({
      owner,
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
    if (result.kind === 'unavailable')
      throw new Error(`search configuration installation unavailable: ${result.phase}`)
  }
}
