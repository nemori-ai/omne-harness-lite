import { useEffect, useRef, useState, type RefObject } from 'react'

export type Placing = Readonly<{
  place: string | null
  waits: boolean
  pressing: boolean
  at: number
}>

export type PlaceGroup<T> = Readonly<{
  place: string | null
  things: readonly T[]
  rank: 0 | 1 | 2 | 3
  at: number
}>

export function placeName(
  place: string | null,
  titles: ReadonlyMap<string, string | null>,
): string {
  if (place === null) return '不属于哪段对话'
  const title = titles.get(place)
  return title === undefined ? '一个会话' : (title ?? '新会话')
}

const rankOf = (place: string | null, placings: readonly Placing[]): PlaceGroup<never>['rank'] => {
  if (place === null) return 3
  if (placings.some(({ waits }) => waits)) return 0
  return placings.some(({ pressing }) => pressing) ? 1 : 2
}

export function placesOf<T>(
  things: readonly T[],
  placing: (thing: T) => Placing,
): readonly PlaceGroup<T>[] {
  const held = new Map<string | null, { things: T[]; placings: Placing[] }>()
  for (const thing of things) {
    const told = placing(thing)
    const block = held.get(told.place) ?? { things: [], placings: [] }
    held.set(told.place, block)
    block.things.push(thing)
    block.placings.push(told)
  }
  return [...held]
    .map(([place, block]) => ({
      place,
      things: block.things,
      rank: rankOf(place, block.placings),
      at: Math.max(...block.placings.map(({ at }) => at)),
    }))
    .sort((left, right) => left.rank - right.rank || right.at - left.at)
}

export function keptPlaces<T>(
  groups: readonly PlaceGroup<T>[],
  before: readonly (string | null)[],
): readonly PlaceGroup<T>[] {
  const kept = before.flatMap(place => groups.find(group => group.place === place) ?? [])
  for (const group of groups) {
    if (before.includes(group.place)) continue
    kept.splice(kept.findLastIndex(({ rank }) => rank <= group.rank) + 1, 0, group)
  }
  return kept
}

export function rememberedPlaces(
  before: readonly (string | null)[],
  order: readonly (string | null)[],
): readonly (string | null)[] {
  const all = [...before]
  for (const [at, place] of order.entries()) {
    if (all.includes(place)) continue
    all.splice(at === 0 ? 0 : all.indexOf(order[at - 1] ?? null) + 1, 0, place)
  }
  return all
}

type Opened = ReadonlyMap<string | null, boolean>

export function openPlaces(order: readonly (string | null)[], opened: Opened): Opened {
  const [first] = order
  if (first === undefined || opened.has(first) || order.some(place => opened.get(place) === true))
    return opened
  return new Map([...opened, [first, true]])
}

function useAway(element: RefObject<HTMLElement | null>): boolean {
  const [away, setAway] = useState(false)
  useEffect(() => {
    const target = element.current
    if (target === null || typeof IntersectionObserver === 'undefined') return undefined
    const observer = new IntersectionObserver(seen => {
      const last = seen.at(-1)
      if (last !== undefined) setAway(!last.isIntersecting)
    })
    observer.observe(target)
    return () => observer.disconnect()
  }, [element])
  return away
}

export type SteadyPlaces<T> = Readonly<{
  groups: readonly PlaceGroup<T>[]
  isOpen: (place: string | null) => boolean
  setOpen: (place: string | null, open: boolean) => void
}>

export function useSteadyPlaces<T>(
  groups: readonly PlaceGroup<T>[],
  reading: string | null,
  page: RefObject<HTMLElement | null>,
): SteadyPlaces<T> {
  const away = useAway(page)
  const held = useRef<Readonly<{ reading: string | null; order: readonly (string | null)[] }>>({
    reading: null,
    order: [],
  })
  const [chosen, setChosen] = useState<Opened>(new Map())
  const stands = !away && reading !== null && held.current.reading === reading
  const before = stands ? held.current.order : []
  const kept = keptPlaces(groups, before)
  const order = kept.map(({ place }) => place)
  held.current = { reading: away ? null : reading, order: rememberedPlaces(before, order) }
  const opened = openPlaces(order, chosen)
  if (reading !== null && !away && opened !== chosen) setChosen(opened)
  useEffect(() => {
    if (away) setChosen(new Map())
  }, [away])
  return {
    groups: kept,
    isOpen: place => opened.get(place) === true,
    setOpen: (place, open) => setChosen(now => new Map([...now, [place, open]])),
  }
}
