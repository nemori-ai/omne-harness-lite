import {
  isDirectoryGone,
  TOUCHED_FILES,
  touchedSince,
  type FileMark,
  type InInstance,
  type TouchedFile,
} from './touched-files.ts'

/** As the session was told that others left it, at `atMs`. */
export type ToldMark = Readonly<{
  atMs: number
  isGone: boolean
  /** Found by looking at the file: no record said who. */
  isCompared: boolean
}> &
  FileMark

/** How it was when the session last saw it or was last told of it. */
export function lastKnownOf(file: TouchedFile): Omit<ToldMark, 'atMs'> {
  if (file.told !== undefined && file.told.atMs >= file.atMs) return file.told
  return file.kind === 'gone'
    ? { version: null, stamp: null, isGone: true, isCompared: false }
    : { version: file.version, stamp: file.stamp, isGone: false, isCompared: false }
}

/** `from`: others moved it here, and the session knew it there. */
export type FileMarked = InInstance & Readonly<{ path: string; from?: string }> & ToldMark

const markOf = ({ atMs, version, stamp, isGone, isCompared }: ToldMark): ToldMark => ({
  atMs,
  version,
  stamp,
  isGone,
  isCompared,
})

/** Files the session was told others left so. One moved counts as touched where it is now. What it never touched, or touched since, is not marked. */
export function toldFilesAfter(
  before: readonly TouchedFile[],
  marks: readonly FileMarked[],
): readonly TouchedFile[] {
  const keyOf = ({ workspace, instance, path }: InInstance & Readonly<{ path: string }>) =>
    JSON.stringify([workspace, instance, path])
  const told = new Map(marks.map(mark => [keyOf(mark), mark]))
  const files = before.filter(file => !isDirectoryGone(file))
  const known = new Map(files.map(file => [keyOf(file), file]))
  const moved = marks.flatMap((mark): TouchedFile[] => {
    const { workspace, instance, path, from } = mark
    if (from === undefined || known.has(keyOf(mark))) return []
    const file = known.get(keyOf({ workspace, instance, path: from }))
    if (file === undefined) return []
    const { version, stamp } = lastKnownOf(file)
    const { atMs } = file
    const place = { workspace, instance, path, atMs, sinceMs: touchedSince(file) }
    return [{ kind: 'seen', ...place, version, stamp, told: markOf(mark) }]
  })
  const marked = before.map(file => {
    const mark = isDirectoryGone(file) ? undefined : told.get(keyOf(file))
    return mark === undefined || mark.atMs < file.atMs ? file : { ...file, told: markOf(mark) }
  })
  return moved.length === 0 ? marked : [...marked, ...moved].slice(-TOUCHED_FILES)
}
