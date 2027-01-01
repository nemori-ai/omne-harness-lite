import type { CatalogEntry } from '@omne-harness/skill-contract'

export type BroughtBounds = Readonly<{ skills: number; letters: number; bytes: number }>

/** `letters`: of what one is for. However many a shared library brings, a step weighs no more than this. */
export const BROUGHT_TOLD: BroughtBounds = Object.freeze({ skills: 30, letters: 240, bytes: 6_000 })

const SAYS =
  'These Skills came with the workspaces attached here: how the people you work for do such work. Before work that one of them is for, read it with Skills.'

export type BroughtSkillsTold = Readonly<{
  says: string
  skills: readonly Readonly<{ name: string; for?: string }>[]
  more?: Readonly<{ skills: number; find: string }>
}>

const cut = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`

/** What an agent is told of the Skills the attached workspaces bring, in the order given; null when they bring none. `beyond`: how many there are after these. Those left out are counted. */
export function broughtSkillsTold(
  entries: readonly CatalogEntry[],
  beyond = 0,
  bounds: BroughtBounds = BROUGHT_TOLD,
): BroughtSkillsTold | null {
  const usable = entries.filter(({ kind }) => kind === 'adopted')
  const total = usable.length + beyond
  if (total === 0) return null
  const lines = usable.slice(0, bounds.skills).map(({ name, description }) => ({
    name: String(name),
    ...(description === undefined ? {} : { for: cut(description, bounds.letters) }),
  }))
  const toldOf = (count: number): BroughtSkillsTold => ({
    says: SAYS,
    skills: lines.slice(0, count),
    ...(total > count ? { more: { skills: total - count, find: 'search with Skills' } } : {}),
  })
  const weighs = (told: BroughtSkillsTold): number =>
    new TextEncoder().encode(JSON.stringify(told)).byteLength
  let count = lines.length
  while (count > 0 && weighs(toldOf(count)) > bounds.bytes) count -= 1
  return toldOf(count)
}
