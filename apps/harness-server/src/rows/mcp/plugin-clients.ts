import type { Context } from '@deepseek-ai/cordis'
import { capabilityId } from '@omne-harness/assets'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SharedClient } from '@omne-harness/mcp-authorization'
import { MCP_SOURCE_PREFIX } from '@omne-harness/mcp-bridge'
import type { GrantKey } from '@omne-harness/mcp-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { mcpEndpointsPoint } from '@omne-harness/mcp-cordis-contract/cordis'
import {
  PLUGIN_CATEGORY,
  heldPlugins,
  oauthClientsOf,
  placesServerMember,
} from '@omne-harness/plugin-host-local'
import type { SecretBindingKey } from '@omne-harness/settings'
import { heldPluginPorts } from '../plugin-host/held-ports.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { endpointItemKey } from './credential.ts'
import { placedOf, placedSecretKey, pluginItemKey } from './placed-governed.ts'

type Read = Outcome<string | 'absent', 'unavailable'>

function secretAt(ctx: Context, key: SecretBindingKey): Read {
  const custody = ctx.get(settingsSecretCustodyKey, false)
  if (custody === undefined) return fail('unavailable')
  try {
    const used = custody.use(key)
    if (used === 'missing') return succeed('absent')
    return typeof used === 'object' ? succeed(used.value) : fail('unavailable')
  } catch {
    return fail('unavailable')
  }
}

/** The body of the plugin a tenant holds under this name; absent when it holds none. */
async function pluginBody(
  ctx: Context,
  tenant: TenantId,
  plugin: string,
): Promise<Outcome<unknown | 'absent', 'unavailable'>> {
  const ref = tenantCodec.encode(tenant)
  const capability = capabilityId(PLUGIN_CATEGORY, plugin)
  const assets = ref.ok ? await ctx.get(tenantAssetsKey, false)?.open(ref.value) : undefined
  if (assets === undefined || !capability.ok) return fail('unavailable')
  const read = await assets.readHeldCapability({ capability: capability.id })
  if (read.kind === 'absent') return succeed('absent')
  if (read.kind !== 'holding' || read.selected === null) return fail('unavailable')
  return succeed(read.selected.body)
}

/** The clients the plugin that put this endpoint brings, with the values the tenant set for them. */
export async function sharedClientsOf(
  ctx: Context,
  key: GrantKey,
): Promise<Outcome<readonly SharedClient[], 'unavailable'>> {
  const placed = placedOf(key.holding)
  if (placed === undefined) return succeed([])
  const body = await pluginBody(ctx, key.tenant, placed.plugin)
  if ('failure' in body) return body
  if (body.ok === 'absent') return succeed([])
  const found: SharedClient[] = []
  for (const client of oauthClientsOf(body.ok)) {
    const id = secretAt(ctx, pluginItemKey(key.tenant, placed.plugin, client.items.id))
    const secret = secretAt(ctx, pluginItemKey(key.tenant, placed.plugin, client.items.secret))
    if ('failure' in id || 'failure' in secret) return fail('unavailable')
    if (id.ok === 'absent') continue
    found.push({
      issuer: client.issuer,
      clientId: id.ok,
      ...(secret.ok === 'absent' ? {} : { secret: secret.ok }),
    })
  }
  return succeed(found)
}

/** The secret of a configured client: the endpoint's own first, then the one its plugin brings for that client id. */
export function configuredSecretOf(ctx: Context) {
  return async (key: GrantKey, clientId: string): Promise<Read> => {
    const own = placedSecretKey(key.tenant, key.holding, 'client-secret')
    const mine = secretAt(ctx, own ?? endpointItemKey(key.tenant, key.endpoint, 'client-secret'))
    if ('failure' in mine || mine.ok !== 'absent') return mine
    const shared = await sharedClientsOf(ctx, key)
    if ('failure' in shared) return shared
    const match = shared.ok.find(each => each.clientId === clientId)
    return succeed(match?.secret ?? 'absent')
  }
}

/** Whether the plugin that put this endpoint still places it: held, enabled or not, with the member in its manifest. */
export function placedHeldOf(ctx: Context) {
  return async (tenant: TenantId, holding: string): Promise<Outcome<boolean, 'unknown'>> => {
    const placed = placedOf(holding)
    if (placed === undefined) return succeed(false)
    const body = await pluginBody(ctx, tenant, placed.plugin)
    if ('failure' in body) return fail('unknown')
    return succeed(
      body.ok !== 'absent' && placesServerMember(body.ok, mcpEndpointsPoint.name, placed.key),
    )
  }
}

/** Whether a plugin of the tenant may still place the endpoint of this tool. After a start the plugins come up one by one: until its own is up, an endpoint is missing and not gone. What cannot be read may hold one. */
export async function endpointMayCome(
  ctx: Context,
  tenant: TenantId,
  tool: string,
): Promise<boolean> {
  if (!tool.startsWith(MCP_SOURCE_PREFIX)) return false
  const ref = tenantCodec.encode(tenant)
  const assets = ctx.get(tenantAssetsKey, false)
  if (!ref.ok || assets === undefined) return true
  if ((await assets.open(ref.value)) === undefined) return true
  const held = await heldPlugins(heldPluginPorts(assets), ref.value)
  const key = tool.slice(MCP_SOURCE_PREFIX.length)
  return (
    held.kind !== 'read' ||
    held.plugins.some(({ manifest }) =>
      manifest.server?.members?.some(
        member => member.point === mcpEndpointsPoint.name && member.key === key,
      ),
    )
  )
}
