/** What brought a row, read from `<category>:<name>`, with the title of that category. */
export type Bringer = Readonly<{ category: string; title: string; name: string }>

export function bringerOf(from: string, label: (category: string) => string): Bringer {
  const colon = from.indexOf(':')
  const category = colon < 0 ? from : from.slice(0, colon)
  return { category, title: label(category), name: colon < 0 ? '' : from.slice(colon + 1) }
}

/** How a page names the one that brought a row: 「插件「X」」. */
export const bringerName = (from: Bringer): string => `${from.title}「${from.name}」`
