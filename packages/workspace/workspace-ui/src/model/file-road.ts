import type { FileSource } from '@omne-harness/file-view-contract'
import type { FileMarks } from './file-marks.ts'
import type { FileAt } from './file-reads.ts'
import type { FileSeeking } from './file-seeking.ts'
import type { FileStanding, FirstLook } from './file-standing.ts'
import { followed, type FileTrails, type Whereabouts } from './file-trails.ts'

export type RoadGiven = Readonly<{
  trails: FileTrails
  file: FileAt
  /** Whether something that was typed in the file is not saved. */
  isDrafted: () => boolean
  /** Whether the person is putting what they typed where nothing is. */
  isPutting: () => boolean
  marks: FileMarks
  seeking: FileSeeking
  /** The same file where it is now, or what is left of it here; null when it cannot be seen there. */
  movedTo: (where: Whereabouts) => Promise<FileSource | null>
}>

/** Where an open file went. What is typed in it does not go to another file that came to its path. */
export function fileRoad(given: RoadGiven, moved: (to: FileSource) => void) {
  const { trails, marks, seeking, file, isDrafted, isPutting, movedTo } = given
  let where: Whereabouts = { path: file.path, apart: null }
  let seen = trails.count(file.at)
  let leaving: Whereabouts | null = null
  let isLost = false
  let isWritten = false

  const seek = () => seeking.follow(file, marks.of(file), isHere)

  function isHere(): boolean {
    for (const step of trails.since(file.at, seen)) {
      if (step.isPast) continue
      const { where: next, isWritten: isAnew } = followed(where, [step], isLost)
      isWritten ||= isAnew
      const isSame = next.path === where.path && next.apart === where.apart
      if (!isSame && (next.apart === null || isDrafted())) where = next
    }
    seen = trails.count(file.at)
    return where.path === file.path && where.apart === null
  }

  async function hasLeft(): Promise<boolean> {
    if (isHere()) return false
    if (leaving === where) return true
    const goal = where
    leaving = goal
    if (goal.apart === null && isDrafted()) {
      const isThere = (): boolean => !isHere() && where.path === goal.path
      const mark = isWritten ? null : marks.of(file)
      if (await seeking.isMisled({ ...file, path: goal.path }, mark, isThere))
        where = { path: file.path, apart: crypto.randomUUID() }
      if (leaving !== goal) return true
      if (!isThere()) return hasLeft()
    }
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
    if (version === null) {
      isLost = (await seek()) === 'lost'
      return hasLeft()
    }
    if (lost?.kind !== 'gone' || !isDrafted()) return false
    if (isPutting()) return true
    where = { path: where.path, apart: crypto.randomUUID() }
    return hasLeft()
  }

  /** Asked of what was seen at its path: it may be another file that came there, or have another spelling now. */
  async function isNoMore({ mark, spelled }: Pick<FirstLook, 'mark' | 'spelled'>) {
    if (isDrafted() && marks.isOther(file, mark)) await seek()
    if (await hasLeft()) return true
    marks.saw(file, mark)
    isLost = false
    isWritten = false
    if (spelled === null) return false
    trails.found(file.at, { from: file.path, to: spelled })
    return hasLeft()
  }

  return { isHere, hasLeft, isOther, isNoMore }
}
