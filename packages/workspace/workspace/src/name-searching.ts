import { foldName, nameMatching, nameTerms } from '@omne-harness/text-search'
import type { NameMatch, NamesAsked, NamesFound } from '@omne-harness/workspace-contract'
import { hasWork, type createNameReading, type Held } from './name-reading.ts'
import { seenFrom } from './name-tree.ts'

type Reading = Pick<ReturnType<typeof createNameReading>, 'walkOn'>

/** Searches the names held of a root, or walks over them where there is no room to hold them. */
export function createNameSearching({ walkOn }: Reading) {
  const nothing = (index: Held): NamesFound => ({
    matches: [],
    isAll: true,
    next: null,
    isWalked: index.isWalked,
    holding: () => null,
  })

  async function walked(
    index: Held,
    { words, after, below = index.start, limit }: NamesAsked,
    signal: AbortSignal,
  ): Promise<NamesFound> {
    const terms = nameTerms(words)
    const matches: NameMatch[] = []
    let at = after
    let isOver = false
    do {
      const page = await walkOn(index, below, at)
      if (page === null) return nothing(index)
      const { hits, next } = page
      for (const { path, kind } of hits) {
        const seen = seenFrom(below, path)
        if (seen === null) continue
        const cut = seen.lastIndexOf('/')
        const matched = nameMatching(
          terms,
          foldName(seen.slice(0, Math.max(cut, 0))),
        )(foldName(seen.slice(cut + 1)))
        if (matched !== null) matches.push({ path, kind, matched })
        at = path
        if (matches.length === limit) break
      }
      isOver = next === null && matches.length < limit
      if (matches.length < limit) at = next ?? at
    } while (!isOver && matches.length < limit && !signal.aborted)
    return {
      matches,
      isAll: isOver,
      next: isOver ? null : at!,
      isWalked: true,
      holding: () => null,
    }
  }

  async function search(index: Held, asked: NamesAsked, signal: AbortSignal): Promise<NamesFound> {
    if (index.isWalked) return walked(index, asked, signal)
    const terms = nameTerms(asked.words)
    const { tree } = index
    const isAll = index.working === null && !hasWork(index) && !index.isDropped
    return {
      matches: { [Symbol.iterator]: () => tree.matches(terms, asked.below ?? index.start) },
      isAll,
      next: null,
      isWalked: false,
      holding: (names, except = []) => (isAll ? tree.holding(names, except) : null),
    }
  }

  return search
}
