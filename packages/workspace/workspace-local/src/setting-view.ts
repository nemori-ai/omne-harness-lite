type View = Readonly<{ definition: unknown; state: Readonly<{ sources: unknown }> }>

/** The one definition a settings read was asked for. Null: it does not carry exactly one. */
export function onlyView(basis: unknown): View | null {
  const views = (basis as { views?: unknown } | null)?.views
  return Array.isArray(views) && views.length === 1 ? (views[0] as View) : null
}
