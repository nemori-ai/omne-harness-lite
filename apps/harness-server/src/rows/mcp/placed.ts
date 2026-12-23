import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer, type HeldItem } from '@omne-harness/assets'
import { list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { EndpointRef } from '@omne-harness/mcp-contract'
import { mcpEndpointsPoint } from '@omne-harness/mcp-cordis-contract/cordis'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { canonicalDigest } from '@omne-harness/tool'
import type { SettingOwner } from '@omne-harness/settings'
import type { LayerAsker } from '../tenant-assets/asker-layers.ts'
import type { AssetLayers } from '../tenant-assets/layers.ts'
import { MCP_CATEGORY, type PlacedEndpoint } from './endpoints.ts'

const PLUGIN = 'plugin:'

/** The endpoints the plugins of a tenant put on the point and in effect for it, each read as the layers read a value of its package. */
// The revision is of the member alone: another version of the plugin that says the same of it leaves its connection be.
// Asked for one endpoint, it lists that key alone and reads that endpoint's body alone.
export async function placedEndpoints(
  ctx: Context,
  layersOf: (asker: LayerAsker) => Promise<AssetLayers | undefined>,
  tenant: TenantId,
  one?: EndpointRef,
): Promise<Outcome<readonly PlacedEndpoint[], 'unknown'>> {
  const ref = tenantCodec.encode(tenant)
  const registry = (ctx.get(dynamisKey, false) as DynamisService | undefined)?.registry()
  if (!ref.ok || registry === undefined) return fail('unknown')
  const scope = scopeOfLayer('tenant', ref.value)
  const read = list<HeldItem>(registry, mcpEndpointsPoint.name, one?.name ?? null, scope)
  if (read.kind !== 'read') return fail('unknown')
  const mine = read.items.filter(
    ({ entry }) =>
      entry.item.from?.startsWith(PLUGIN) === true &&
      entry.item.valueAt !== undefined &&
      (one === undefined || `${entry.item.from}/${entry.key}` === one.holding),
  )
  if (mine.length === 0) return succeed([])
  const layers = await layersOf({ tenant })
  if (layers === undefined) return fail('unknown')
  const found: PlacedEndpoint[] = []
  for (const { entry } of mine) {
    const { item, key } = entry
    const body = await layers.body(item)
    if (body === undefined) return fail('unknown')
    found.push({
      name: key,
      holding: `${item.from}/${key}`,
      enabled: item.disabled !== true,
      revision: canonicalDigest([item.asset, item.valueAt ?? '', body]),
      body,
    })
  }
  return succeed(found)
}

/** The endpoint an independent setting of a plugin is for, as its identity: the plugin and the key. */
export function placedSettingsKey(owner: SettingOwner): string | undefined {
  const prefix = `${MCP_CATEGORY}:`
  if (owner.kind !== 'independent' || !owner.providerId.startsWith(PLUGIN)) return undefined
  if (!owner.definitionId.startsWith(prefix)) return undefined
  return `${owner.providerId}/${owner.definitionId.slice(prefix.length)}`
}
