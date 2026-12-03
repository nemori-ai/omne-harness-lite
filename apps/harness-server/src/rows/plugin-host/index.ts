import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { CategoryView } from '@omne-harness/assets'
import { memberItemId, memberSettingItems } from '@omne-harness/plugin-host-local'
import { pluginCategory } from '@omne-harness/plugin-host-local/cordis'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import { gateOfItem, gatedCategoryContract, type CategoryGate } from '../../entry/category-gates.ts'
import { defineRow } from '../../row.ts'
import { pluginEffectPorts } from './effect-ports.ts'

/** The gates a plugin has beyond the one of its tools: one for each governance item the category of a data member declares for it. */
// The default is the category's; a plugin cannot write it. The gate goes when the member goes.
export async function memberGates(
  categories: CategoryView,
  body: Parameters<typeof memberSettingItems>[1],
): Promise<readonly CategoryGate[]> {
  const items = await memberSettingItems(categories, body)
  return items.flatMap(({ category, key, item }) => {
    const title = `${key}：${item.presentation.title}`
    const gate = gateOfItem(memberItemId(category, key, item.id), title, item)
    return gate === undefined ? [] : [gate]
  })
}

/** Plugin on the server. It registers Plugin as a category of the assets, with its point and what it tells of its own. */
export const pluginHostRow = defineRow({
  row: 'plugin-host',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [assetCategoriesKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: pluginCategory(pluginEffectPorts, {
    gated: (contract, categories) =>
      gatedCategoryContract(
        contract,
        { ...GUEST_TOOL_GATES, gates: [...GUEST_TOOL_GATES.gates] },
        body => memberGates(categories, body),
      ),
  }),
})
