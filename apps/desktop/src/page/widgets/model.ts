import { ask, list, type Registry } from '@omne-harness/dynamis'
import { tenantScope } from '@omne-harness/shell-contract'
import {
  TRAY_TITLE_POINT,
  WIDGET_POINT,
  edgeOf,
  sizeOf,
  type Edge,
  type TrayTitleItem,
  type WidgetItem,
} from './points.ts'

/** One widget as the host page opens it: its name, the plugin that put it, what it says of itself. */
export type Standing = Readonly<{
  key: string
  plugin: string
  /** Who put it, in which generation: a new generation is a new drawing. */
  by: string
  title: string
  width: number
  height: number
  edge: Edge
  item: WidgetItem
}>

const isWidget = (item: unknown): item is WidgetItem => {
  if (typeof item !== 'object' || item === null) return false
  const { title, render } = item as Partial<WidgetItem>
  return typeof title === 'string' && typeof render === 'function'
}

/** The widgets that stand for a tenant now: one per key; a key two plugins put, or an item that is not one, opens nothing. */
export type PluginOf = (fiber: string) => string | undefined

export function widgetsNow(
  registry: Registry,
  tenant: string | undefined,
  pluginOf: PluginOf,
): readonly Standing[] {
  if (tenant === undefined) return []
  const asker = tenantScope(tenant)
  const listing = list<unknown>(registry, WIDGET_POINT, null, asker)
  const keys = [
    ...new Set(listing.kind === 'read' ? listing.items.map(each => each.entry.key) : []),
  ].sort()
  return keys.flatMap(key => {
    const answer = ask<unknown>(registry, WIDGET_POINT, key, asker)
    if (answer.kind !== 'one' || !isWidget(answer.entry.item)) return []
    const item = answer.entry.item
    const plugin = answer.holders.map(holder => pluginOf(holder.fiber)).find(Boolean) ?? ''
    const by = answer.holders.map(holder => `${holder.fiber}#${holder.generation}`).join(' ')
    return [
      {
        key,
        plugin,
        by,
        title: item.title.slice(0, 40),
        ...sizeOf(item),
        edge: edgeOf(item),
        item,
      },
    ]
  })
}

/** The tray title item that stands for a tenant now; none when there is none, or two of them. */
export function trayTitleNow(
  registry: Registry,
  tenant: string | undefined,
): TrayTitleItem | undefined {
  if (tenant === undefined) return undefined
  const answer = ask<unknown>(registry, TRAY_TITLE_POINT, '', tenantScope(tenant))
  if (answer.kind !== 'one') return undefined
  const item = answer.entry.item as Partial<TrayTitleItem> | null
  return typeof item?.watch === 'function' ? (item as TrayTitleItem) : undefined
}
