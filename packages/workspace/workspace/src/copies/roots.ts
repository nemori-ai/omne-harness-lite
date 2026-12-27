import { relative, sep } from 'node:path'
import {
  relativePath,
  ROOT_PATH,
  type RelativePath,
  type RootOfWork,
} from '@omne-harness/workspace-contract'
import type { Place } from './places.ts'

export type RootPlaced = Readonly<{ asked: RootOfWork; place: Place; isCopy: boolean }>

/** One copy, and the roots that are in it: itself, and those whose directories are below its own. */
export type Covered = Readonly<{
  outer: RootPlaced
  inside: readonly Readonly<{ root: RootPlaced; below: RelativePath }>[]
}>

function belowOf(outer: Place, inner: Place): RelativePath | null {
  const way = relative(outer.root.root, inner.root.root)
  if (way === '') return ROOT_PATH
  return way.startsWith(`..${sep}`) || way === '..' ? null : relativePath(way.split(sep).join('/'))
}

/** One that is only read gets no copy, but where it lies in one that does, it is read there. */
export function cover(roots: readonly RootPlaced[]): Readonly<{
  copies: readonly Covered[]
  asTheyAre: readonly RootPlaced[]
}> {
  const byLength = roots.toSorted(
    (one, other) => one.place.root.root.length - other.place.root.root.length,
  )
  const outers: RootPlaced[] = []
  for (const root of byLength)
    if (!root.asked.isReadOnly && outers.every(outer => belowOf(outer.place, root.place) === null))
      outers.push(root)
  const outerOf = (root: RootPlaced) =>
    outers.find(outer => belowOf(outer.place, root.place) !== null)
  return {
    copies: outers.map(outer => ({
      outer,
      inside: roots
        .filter(root => outerOf(root) === outer)
        .map(root => ({ root, below: belowOf(outer.place, root.place)! })),
    })),
    asTheyAre: roots.filter(root => outerOf(root) === undefined),
  }
}
