import {
  isDirectoryGone,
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

/** Files the session was told others left so. What it never touched, or touched since, is not marked. */
export function toldFilesAfter(
  before: readonly TouchedFile[],
  marks: readonly (InInstance & Readonly<{ path: string }> & ToldMark)[],
): readonly TouchedFile[] {
  const keyOf = ({ workspace, instance, path }: InInstance & Readonly<{ path: string }>) =>
    JSON.stringify([workspace, instance, path])
  const told = new Map(marks.map(mark => [keyOf(mark), mark]))
  return before.map(file => {
    const mark = isDirectoryGone(file) ? undefined : told.get(keyOf(file))
    if (mark === undefined || mark.atMs < file.atMs) return file
    const { atMs, version, stamp, isGone, isCompared } = mark
    return { ...file, told: { atMs, version, stamp, isGone, isCompared } }
  })
}
