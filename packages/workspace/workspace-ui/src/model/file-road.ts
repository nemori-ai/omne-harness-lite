import type { FileSource } from '@omne-harness/file-view-contract'
import type { FileAt } from './file-reads.ts'
import type { FileStanding } from './file-standing.ts'
import { whereabouts, type FileTrails, type Whereabouts } from './file-trails.ts'

export type RoadGiven = Readonly<{
  trails: FileTrails
  file: FileAt
  /** Whether something that was typed in the file is not saved. */
  isDrafted: () => boolean
  /** Whether the person is putting what they typed where nothing is. */
  isPutting: () => boolean
  /** The same file where it is now, or what is left of it here; null when it cannot be seen there. */
  movedTo: (where: Whereabouts) => Promise<FileSource | null>
}>

/** Where an open file went. What is typed in it does not go to another file that came to its path. */
export function fileRoad(given: RoadGiven, moved: (to: FileSource) => void) {
  const { trails, file, isDrafted, isPutting, movedTo } = given
  let where: Whereabouts = { path: file.path, apart: null }
  let seen = trails.count(file.at)
  let leaving: Whereabouts | null = null

  function isHere(): boolean {
    for (const step of trails.since(file.at, seen)) {
      const next = step.isPast ? where : whereabouts(where, [step])
      const isSame = next.path === where.path && next.apart === where.apart
      if (!isSame && (next.apart === null || isDrafted())) where = next
    }
    seen = trails.count(file.at)
    return where.path === file.path && where.apart === null
  }

  /** False too when it cannot be seen where it went. */
  async function hasLeft(): Promise<boolean> {
    if (isHere()) return false
    if (leaving === where) return true
    const goal = where
    leaving = goal
    const to = await movedTo(goal)
    if (leaving !== goal) return true
    if (to === null) leaving = null
    else moved(to)
    return to !== null
  }

  /** Asked before the file is said to be gone, or to have another version: the record may tell what became of it. */
  async function isOther(
    version: string | null,
    { seen: known, lost }: Pick<FileStanding, 'seen' | 'lost'>,
  ): Promise<boolean> {
    if (version !== null && (version === known.version || !isDrafted())) return false
    await trails.readOn(file.at)
    if (await hasLeft()) return true
    if (version === null || lost?.kind !== 'gone' || !isDrafted()) return false
    if (isPutting()) return true
    where = { path: where.path, apart: crypto.randomUUID() }
    return hasLeft()
  }

  return { isHere, hasLeft, isOther }
}
