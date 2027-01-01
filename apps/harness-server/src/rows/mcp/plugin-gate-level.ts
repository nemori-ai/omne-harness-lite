import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { PLUGIN_CATEGORY } from '@omne-harness/plugin-host-local'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import type { GateLevel } from './look-port.ts'

/** How the person set one permission of a plugin the tenant holds: only automatic lets a call go out with nobody to ask. */
export async function pluginGateLevel(
  ctx: Context,
  tenant: TenantId,
  plugin: string,
  gate: string,
): Promise<GateLevel> {
  const service = ctx.get(tenantAssetSettingsKey, false)
  const asset = { category: PLUGIN_CATEGORY, name: plugin }
  const views = (await service?.items({ tenant, asset })) ?? 'unknown'
  const view = views === 'unknown' ? undefined : views.find(each => each.item === gate)
  if (view?.kind !== 'permission' || view.effective.kind === 'undeclared') return 'unknown'
  if (view.effective.kind !== 'value') return 'deny'
  const { value } = view.effective
  return value === 'auto' || value === 'ask' || value === 'deny' ? value : 'unknown'
}
