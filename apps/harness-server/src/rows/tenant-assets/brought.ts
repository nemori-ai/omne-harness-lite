/** One thing a workspace brings, and what it is for; `from` names the workspace when several are attached. */
export type BroughtThing = Readonly<{ name: string; for?: string; from?: string }>

/** `letters`: of what one is for. However many a shared library brings, a step weighs no more than this. */
export type BroughtBounds = Readonly<{ things: number; letters: number; bytes: number }>

/** How things of one kind are told: under which word, in which sentence, and where the rest are found. */
export type BroughtWords<K extends string> = Readonly<{ kind: K; says: string; find: string }>

export type BroughtTold<K extends string> = Readonly<
  { says: string } & Record<K, readonly BroughtThing[]>
> &
  Readonly<{ more?: Readonly<Record<K, number> & { find: string }> }>

const cut = (text: string, most: number): string =>
  text.length <= most ? text : `${text.slice(0, most - 1)}…`

const weighs = (told: unknown): number =>
  new TextEncoder().encode(JSON.stringify(told)).byteLength

/** What an agent is told of the things of one kind the attached workspaces bring, in the order given; null when they bring none. `beyond`: how many there are after these. Those left out are counted. */
export function broughtTold<K extends string>(
  { kind, says, find }: BroughtWords<K>,
  things: readonly BroughtThing[],
  beyond: number,
  bounds: BroughtBounds,
): BroughtTold<K> | null {
  const total = things.length + beyond
  if (total === 0) return null
  const lines = things
    .slice(0, bounds.things)
    .map(each => (each.for === undefined ? each : { ...each, for: cut(each.for, bounds.letters) }))
  const toldOf = (count: number) =>
    ({
      says,
      [kind]: lines.slice(0, count),
      ...(total > count ? { more: { [kind]: total - count, find } } : {}),
    }) as BroughtTold<K>
  let count = lines.length
  while (count > 0 && weighs(toldOf(count)) > bounds.bytes) count -= 1
  return toldOf(count)
}
