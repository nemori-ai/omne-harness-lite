import type { Context } from '@deepseek-ai/cordis'
import { capabilityId } from '@omne-harness/assets'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { PLUGIN_CATEGORY } from '@omne-harness/plugin-host-local'
import { tenantAssetsKey } from '../tenant-assets/service.ts'

export type HeldPluginBody = Readonly<{ held: string; body: unknown }>

/** The plugin a tenant holds under this name, enabled or not: its holding and the body of its version. */
export async function heldPluginOf(
  ctx: Context,
  tenant: TenantId,
  plugin: string,
): Promise<Outcome<HeldPluginBody | 'absent', 'unavailable'>> {
  const ref = tenantCodec.encode(tenant)
  const capability = capabilityId(PLUGIN_CATEGORY, plugin)
  const assets = ref.ok ? await ctx.get(tenantAssetsKey, false)?.open(ref.value) : undefined
  if (assets === undefined || !capability.ok) return fail('unavailable')
  const read = await assets.readHeldCapability({ capability: capability.id })
  if (read.kind === 'absent') return succeed('absent')
  if (read.kind !== 'holding' || read.selected === null) return fail('unavailable')
  return succeed({ held: read.holding.holdingRef, body: read.selected.body })
}
