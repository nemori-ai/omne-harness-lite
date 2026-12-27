import type { ConventionListener } from '../convention-point.ts'
import { isIn, type Move } from './change-names.ts'
import { nameIn } from './convention-files.ts'
import type { FileTrails } from './file-trails.ts'
import type { WatchedInstance } from './file-watch.ts'
import type { WatchInstance } from './shared-watch.ts'

type Side = 'heard' | 'recorded'
export const MOVES_KNOWN = 1_000

/** The same move is heard as it is made and found in the record, in either order: whichever comes first counts. */
function firstOfTwo(): (move: Move, side: Side) => boolean {
  const seen = new Map<string, Record<Side, number>>()
  return ({ from, to }, side) => {
    const key = JSON.stringify([from, to])
    const counts = seen.get(key) ?? { heard: 0, recorded: 0 }
    seen.set(key, counts)
    for (const oldest of seen.keys()) {
      if (seen.size <= MOVES_KNOWN) break
      seen.delete(oldest)
    }
    counts[side] += 1
    return counts[side] > counts[side === 'heard' ? 'recorded' : 'heard']
  }
}

/** What happens in one directory of an instance, by the names it has there. A move is told once, whether it is heard as
 * it is made or found in the record after the connection was lost. */
export function watchDirectory(
  {
    watch,
    trails,
    settled,
  }: Readonly<{
    watch: WatchInstance
    trails: FileTrails
    /** Waited for when it is not known what changed: moves that nobody told of may be found, and are told first. */
    settled: () => Promise<void>
  }>,
  at: WatchedInstance,
  directory: string,
  { changed, moved }: ConventionListener,
): () => void {
  let known = trails.count(at)
  let isOver = false
  const isFirst = firstOfTwo()
  const isAround = (path: string): boolean => isIn(directory, path)

  const tellOf = (path: string): void => {
    const name = nameIn(directory, path)
    if (isAround(path)) changed(null)
    else if (name !== null) changed([name])
  }
  const tellMove = ({ from, to }: Move): void => {
    const name = nameIn(directory, from)
    if (name !== null) moved(name, nameIn(directory, to))
    else tellOf(isAround(from) ? from : to)
  }
  const stopTrails = trails.subscribe(() => {
    const steps = trails.since(at, known)
    known += steps.length
    for (const step of steps) {
      if (step.isPast) continue
      if (step.kind === 'removed') tellOf(step.path)
      if (step.kind === 'moved' && isFirst(step, 'recorded')) tellMove(step)
    }
  })
  const stopWatch = watch(at, {
    heard(change) {
      if (change === null)
        return void settled().finally(() => {
          if (!isOver) changed(null)
        })
      for (const move of change.moved) if (isFirst(move, 'heard')) tellMove(move)
      if (change.files.some(isAround)) return changed(null)
      const paths = change.files.flatMap(path => nameIn(directory, path) ?? [])
      if (paths.length > 0) changed(paths)
    },
    behind: () => undefined,
  })
  return () => {
    isOver = true
    stopTrails()
    stopWatch()
  }
}
