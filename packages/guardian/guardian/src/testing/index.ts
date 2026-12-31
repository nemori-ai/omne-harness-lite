import type { At } from '@omne-harness/guardian-contract'
import type { Kept, Reviews } from '../ports.ts'

export { reviewsConformance } from './conformance.ts'

const isDone = ({ review }: Kept) => review.state === 'concluded'

/** Reviews in memory, as a store of the deployment keeps them: one name once, and each step on the one before. */
export function memoryReviews(): Reviews & Readonly<{ all(): readonly Kept[] }> {
  const tenants = new Map<string, Map<string, Kept>>()
  const of = ({ tenant }: At) => {
    const known = tenants.get(tenant) ?? new Map<string, Kept>()
    tenants.set(tenant, known)
    return known
  }
  const latestFirst = (at: At) =>
    [...of(at).values()]
      .filter(isDone)
      .toReversed()
      .toSorted((a, b) => b.atMs - a.atMs)
  return {
    async read(at, id) {
      return of(at).get(id) ?? null
    },
    async lately(at, line, last, most) {
      return latestFirst(at)
        .filter(each => each.line === line && each.last === last)
        .slice(0, most)
    },
    async latest(at, most) {
      return latestFirst(at).slice(0, most)
    },
    async keep(at, before, next) {
      const now = of(at).get(next.id)?.review ?? null
      if (JSON.stringify(now) !== JSON.stringify(before)) return false
      of(at).set(next.id, next)
      return true
    },
    all: () => [...tenants.values()].flatMap(kept => [...kept.values()]),
  }
}
