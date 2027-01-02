import type { Context } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { PLUGIN_CATEGORY, memberItemId } from '@omne-harness/plugin-host-local'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { DEFINITION_CATEGORY } from './entry.ts'
import { entriesOf } from './held-names.ts'

/** `closed`: nobody opened it, or there is none to open. `unsettled`: what was set for it belongs to an earlier declaration; it opens nothing. */
export type SwitchStanding = 'open' | 'closed' | 'unsettled' | 'unavailable'

const PLUGIN = `${PLUGIN_CATEGORY}:`

/** Where the switches of a definition are kept: on its own holding, or on that of the plugin that brings it. */
export const holderOfEntry = (name: string, from: string | undefined) =>
  from?.startsWith(PLUGIN) === true
    ? {
        asset: { category: PLUGIN_CATEGORY, name: from.slice(PLUGIN.length) },
        itemOf: (item: string) => memberItemId(DEFINITION_CATEGORY, name, item),
      }
    : { asset: { category: DEFINITION_CATEGORY, name }, itemOf: (item: string) => item }

async function holderOf(ctx: Context, tenant: TenantId, name: string) {
  const layers = await askerLayersOf(ctx, DEFINITION_CATEGORY)({ tenant })
  const entries = layers && (await entriesOf(layers, DEFINITION_CATEGORY))
  if (entries === undefined) return undefined
  return holderOfEntry(
    name,
    entries.find(each => each.enabled && each.capability.name === name)?.from,
  )
}

/** Whether a person opened this switch of a definition the tenant holds. What a workspace carries has none: ask only for what is held. */
export const definitionSwitchIn =
  (ctx: Context) =>
  async (tenant: TenantId, name: string, item: string): Promise<SwitchStanding> => {
    const holder = await holderOf(ctx, tenant, name)
    const settings = ctx.get(tenantAssetSettingsKey, false)
    if (holder === undefined || settings === undefined) return 'unavailable'
    const rows = await settings.rows({ tenant, asset: holder.asset })
    if (rows === 'unknown') return 'unavailable'
    const view = rows.find(each => each.item === holder.itemOf(item))
    if (view?.kind === 'unsettled') return 'unsettled'
    if (view?.kind !== 'ordinary') return 'closed'
    const { value } = view.effective
    return value.kind === 'set' && value.value === true ? 'open' : 'closed'
  }
