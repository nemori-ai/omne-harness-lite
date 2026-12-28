import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { CategoryView } from '@omne-harness/assets'
import {
  OFFICIAL_SKILLS as PLUGIN_SKILLS,
  memberItemId,
  memberSettingItems,
  placedData,
  PORTS_POINT,
  serverAsks,
  pluginManifestOf,
  stockContract,
  type PortEffect,
  type PortItem,
} from '@omne-harness/plugin-host-local'
import { pluginCategory } from '@omne-harness/plugin-host-local/cordis'
import { GUEST_TOOL_GATES } from '@omne-harness/tool-host-local'
import { gateOfItem, gatedCategoryContract, type CategoryGate } from '../../entry/category-gates.ts'
import {
  declaredToolGates,
  PERMISSION_DECLARATIONS_POINT,
} from '../../entry/permission-declarations.ts'
import {
  consentGate,
  consentOfPort,
  consentsOf,
  type ConsentOfPort,
} from '../../entry/plugin-consents.ts'
import { ask, declare, deployment } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { defineRow } from '../../row.ts'
import { officialHosts } from '../plugin-storage/points.ts'
import { bringOfficialSkills } from '../skills/official-skills.ts'
import { pluginEffectPorts } from './effect-ports.ts'
import { withProgramCalls } from './program-calls.ts'
import { SHIPPED_STOCK, stockIn } from './stock-files.ts'

const DECLARED_DEFAULT = GUEST_TOOL_GATES.declared.default

/** The gates a plugin has beyond the one of its tools: one for each governance item the category of a data member declares for it, then what a person allows before it has it, then the ones it declares for its tools. */
// Defaults are the categories'; a plugin cannot write one, and what it asks for tells whether it can only read. A gate goes when its member or its declaration goes.
export async function memberGates(
  categories: CategoryView,
  body: Parameters<typeof memberSettingItems>[1],
  effectOf: (port: string) => PortEffect,
  ofPort: ConsentOfPort = () => undefined,
): Promise<readonly CategoryGate[]> {
  const items = await memberSettingItems(categories, body)
  const carried = items.flatMap(({ category, key, item }) => {
    const title = `${key}：${item.presentation.title}`
    const gate = gateOfItem(memberItemId(category, key, item.id), title, item)
    return gate === undefined ? [] : [gate]
  })
  const consents = consentsOf(pluginManifestOf(body) ?? {}, ofPort)
    .filter(consent => !carried.some(found => found.id === consent.id))
    .map(consentGate)
  const taken = [...carried, ...consents]
  const placed = placedData(body, PERMISSION_DECLARATIONS_POINT)
  const declared = placed === undefined ? [] : declaredToolGates(placed.name, placed.items)
  const asks = serverAsks(body)
  const onlyReads =
    asks !== undefined && !asks.reachesOut && asks.needs.every(port => effectOf(port) === 'read')
  const reading = GUEST_TOOL_GATES.gates.flatMap(({ readingDefault, ...gate }) =>
    onlyReads && !declared.some(({ id }) => id === gate.id)
      ? [{ ...gate, default: readingDefault }]
      : [],
  )
  return [
    ...taken,
    ...reading,
    ...declared
      .filter(gate => !taken.some(found => found.id === gate.id))
      .map(({ id, title, description, ...ceiling }) => ({
        id,
        title,
        description: description ?? `{name} 里点名「${title}」的工具都按这一项放行。`,
        default: DECLARED_DEFAULT,
        ...ceiling,
      })),
  ]
}

/** A port nobody lends now may be of any kind: it counts as one that can do more than read. */
function portEffect(ctx: Context, port: string): PortEffect {
  const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
  const lent = registry && ask<PortItem>(registry, PORTS_POINT, port, deployment)
  return lent?.kind === 'one' ? (lent.entry.item.effect ?? 'other') : 'other'
}

const basePluginOf = (ofPort: ConsentOfPort) =>
  pluginCategory(pluginEffectPorts, {
    official: ctx => host => {
      const registry = (ctx.get(dynamisKey) as DynamisService | undefined)?.registry()
      return registry !== undefined && officialHosts(registry).has(host)
    },
    gated: (contract, categories, ctx) =>
      gatedCategoryContract(
        withProgramCalls(contract),
        { ...GUEST_TOOL_GATES, gates: [...GUEST_TOOL_GATES.gates] },
        body => memberGates(categories, body, port => portEffect(ctx, port), ofPort),
      ),
  })

export const pluginHostConfig = z.strictObject({
  /** Where the plugins this deployment carries for tenants to install are, one directory each. */
  stockDirectory: z
    .string()
    .refine(isAbsolute, 'the directory of the plugins in stock is an absolute path')
    .default(SHIPPED_STOCK),
})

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
  plugin: {
    name: 'plugin-host',
    inject: [assetCategoriesKey],
    Config: pluginHostConfig,
    async apply(ctx: Context, raw: unknown) {
      const { stockDirectory } = pluginHostConfig.parse(raw ?? {})
      const logger = ctx.logger('plugin-host')
      const stocked = await stockIn(stockDirectory, line => logger.warn(line))
      // Without its point whoever asks for the stock is told that it cannot be read.
      if (stocked !== null)
        ctx.inject([dynamisKey], child => {
          ;(child.get(dynamisKey) as DynamisService).put([declare(stockContract), ...stocked])
        })
      ctx.plugin(basePluginOf(consentOfPort(ctx)))
      await bringOfficialSkills(ctx, 'plugin-official-skills', PLUGIN_SKILLS)
    },
  },
})
