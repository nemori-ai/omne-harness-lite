import { evaluateSettings } from '@omne-harness/settings'

type View = Readonly<{ definition: unknown; state: Readonly<{ sources: unknown }> }>

/** The one definition a settings read was asked for. Null: it does not carry exactly one. */
export function onlyView(basis: unknown): View | null {
  const views = (basis as { views?: unknown } | null)?.views
  return Array.isArray(views) && views.length === 1 ? (views[0] as View) : null
}

/** The number an item of the one definition stands at. Null: the read does not carry a value of it. */
export function numberIn(basis: unknown, item: string): number | null {
  const view = onlyView(basis)
  if (view === null) return null
  const evaluated = evaluateSettings({ definition: view.definition, sources: view.state?.sources })
  if (evaluated.kind !== 'complete') return null
  const entry = evaluated.entries.find(({ itemId }) => itemId === item)
  const value = entry?.value.kind === 'value' ? entry.value.value : undefined
  return typeof value === 'number' ? value : null
}
