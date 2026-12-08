import type { Context } from '@deepseek-ai/cordis'
import { capabilityId } from '@omne-harness/assets'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SharedClient } from '@omne-harness/mcp-authorization'
import type { GrantKey } from '@omne-harness/mcp-contract/provider'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { mcpEndpointsPoint } from '@omne-harness/mcp-cordis-contract/cordis'
import {
  PLUGIN_CATEGORY,
  oauthClientsOf,
  placesServerMember,
} from '@omne-harness/plugin-host-local'
import type { SecretBindingKey } from '@omne-harness/settings'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import { holdingKey } from '../../assets/official-holdings.ts'
import { categoryCapabilityId } from '../../entry/category-gates.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { settingsSecretCustodyKey } from '../secret-custody/index.ts'
import { endpointItemKey } from './credential.ts'
import { placedOf, placedSecretKey } from './placed-governed.ts'

type Read = Outcome<string | 'absent', 'unavailable'>

/** Where a plugin-level settings item of a plugin the tenant holds is kept. */
function pluginItemKey(tenant: TenantId, plugin: string, item: string): SecretBindingKey {
  return holdingKey(
    { layer: 'tenant', tenant },
    {
      providerId: GUEST_TOOL_GATES.ownerId,
      definitionId: categoryCapabilityId(PLUGIN_CATEGORY, plugin),
    },
    item,
  )
}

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
