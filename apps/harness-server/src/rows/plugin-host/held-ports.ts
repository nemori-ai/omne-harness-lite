import type { HeldPluginPorts } from '@omne-harness/plugin-host-local'
import { officialAt } from '../tenant-assets/layers.ts'
import type { TenantAssetsService } from '../tenant-assets/service.ts'

/** What a tenant sees as plugins, read through its assets: the layers, and the body of a version, which for an official one the deployment brings. */
export const heldPluginPorts = (
  assets: Pick<TenantAssetsService, 'open' | 'layerSources' | 'official'>,
): HeldPluginPorts => ({
  sources: tenant => assets.layerSources(tenant),
  async body(tenant, { asset, version }) {
    const brought = officialAt(assets.official, asset, version)
    if (brought !== undefined) return brought.body
    const read = await (await assets.open(tenant))?.readVersion({ assetRef: asset, version })
    return read?.kind === 'version' ? read.version.body : undefined
  },
})
