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
import { heldPluginOf } from './held-plugin.ts'
import { placedHolding, placedOf, type Placed } from './placed-governed.ts'

const PLUGIN = 'plugin:'
const pluginOf = ({ from }: HeldItem): string => from?.slice(PLUGIN.length) ?? ''

/** The endpoints the plugins of a tenant put on the point and in effect for it, each read as the layers read a value of its package. */
// The revision is of the member alone: another version of the plugin that says the same of it leaves its connection be.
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
  const wanted = one === undefined ? undefined : placedOf(one.holding)
  const read = list<HeldItem>(registry, mcpEndpointsPoint.name, one?.name ?? null, scope)
  if (read.kind !== 'read') return fail('unknown')
  const mine = read.items.filter(
    ({ entry }) =>
      entry.item.from?.startsWith(PLUGIN) === true &&
      entry.item.valueAt !== undefined &&
      (wanted === undefined ||
        (entry.item.from === `${PLUGIN}${wanted.plugin}` && entry.key === wanted.key)),
  )
  if (mine.length === 0) return succeed([])
  const plugins = new Map<string, string | undefined>()
  for (const plugin of new Set(mine.map(({ entry }) => pluginOf(entry.item)))) {
    const held = await heldPluginOf(ctx, tenant, plugin)
    if ('failure' in held) return fail('unknown')
    plugins.set(plugin, held.ok === 'absent' ? undefined : held.ok.held)
  }
  const layers = await layersOf({ tenant })
  if (layers === undefined) return fail('unknown')
  const found: PlacedEndpoint[] = []
  for (const { entry } of mine) {
    const { item, key } = entry
    const body = await layers.body(item)
    if (body === undefined) return fail('unknown')
    const plugin = pluginOf(item)
    const held = plugins.get(plugin)
    found.push({
      name: key,
      holding: placedHolding({ plugin, ...(held === undefined ? {} : { held }), key }),
      enabled: item.disabled !== true,
      revision: canonicalDigest([item.asset, item.valueAt ?? '', body]),
      body,
    })
  }
  return succeed(found)
}

/** Whether an independent setting is of the endpoint a plugin put. */
export const isSettingOfPlaced = (owner: SettingOwner, { plugin, key }: Placed): boolean =>
  owner.kind === 'independent' &&
  owner.providerId === `${PLUGIN}${plugin}` &&
  owner.definitionId === `${MCP_CATEGORY}:${key}`
