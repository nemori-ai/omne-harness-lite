import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { PLUGIN_CATEGORY } from '@omne-harness/plugin-host-local'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import type { GateLevel } from './look-port.ts'

/** How the person set one permission of an asset the tenant holds. */
export async function assetGateLevel(
  ctx: Context,
  tenant: TenantId,
  { category, name }: Readonly<{ category: string; name: string }>,
  gate: string,
): Promise<GateLevel> {
  const service = ctx.get(tenantAssetSettingsKey, false)
  const asset = { category, name }
  const views = (await service?.items({ tenant, asset })) ?? 'unknown'
  const view = views === 'unknown' ? undefined : views.find(each => each.item === gate)
  if (view?.kind !== 'permission' || view.effective.kind === 'undeclared') return 'unknown'
  if (view.effective.kind !== 'value') return 'deny'
  const { value } = view.effective
  return value === 'auto' || value === 'ask' || value === 'deny' ? value : 'unknown'
}

/** That of a plugin: only automatic lets a call go out with nobody to ask. */
export const pluginGateLevel = (
  ctx: Context,
  tenant: TenantId,
  plugin: string,
  gate: string,
): Promise<GateLevel> =>
  assetGateLevel(ctx, tenant, { category: PLUGIN_CATEGORY, name: plugin }, gate)
