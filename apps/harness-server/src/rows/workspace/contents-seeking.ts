import type { BigIntStats, Dirent } from 'node:fs'
import { lstat, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import {
  pathSegments,
  relativePath,
  ROOT_PATH,
  type ContentsAnswer,
  type ContentsAt,
  type FileMark,
  type FileSought,
} from '@omne-harness/workspace-contract'
import { meet } from './contents-place.ts'

export const SEEK_MS = 1_000
const AT_ONCE = 32
const GIT = '.git'

/** By the number the volume has for the file and the moment it was made; where no such moment is kept, by what it was when it was last written. One with a second name has none: it may be left under the other. */
export function markOf(stat: BigIntStats): FileMark | undefined {
  if (!stat.isFile() || stat.nlink !== 1n) return undefined
  const since = stat.birthtimeNs > 0n ? stat.birthtimeNs : `${stat.size}@${stat.mtimeNs}`
  return `${stat.ino}:${since}` as FileMark
}

type Names = readonly string[]
type Directory = Readonly<{
  names: Names
  files: readonly Names[]
  directories: readonly Names[]
  changedNs: bigint
}>
type Below = Readonly<{ root: string; volume: bigint }>

const statAt = ({ root }: Below, names: Names): Promise<BigIntStats | null> =>
  lstat(join(root, ...names), { bigint: true }).catch(() => null)

async function directoryAt(below: Below, names: Names): Promise<Directory | null> {
  const stat = await statAt(below, names)
  if (stat?.isDirectory() !== true || stat.dev !== below.volume) return null
  const entries = await readdir(join(below.root, ...names), { withFileTypes: true }).catch(
    () => null,
  )
  if (entries === null) return null
  const those = (is: (entry: Dirent) => boolean) =>
    entries.filter(is).map(({ name }): Names => [...names, name])
  return {
    names,
    files: those(entry => entry.isFile()),
    directories: those(entry => entry.isDirectory() && entry.name !== GIT),
    changedNs: stat.mtimeNs > stat.ctimeNs ? stat.mtimeNs : stat.ctimeNs,
  }
}

function* inGroups<T>(all: Iterable<T>): Generator<readonly T[]> {
  let group: T[] = []
  for (const each of all) {
    group.push(each)
    if (group.length < AT_ONCE) continue
    yield group
    group = []
  }
  if (group.length > 0) yield group
}

/** The nearest directory above a path that is still there. */
async function nearest(below: Below, was: Names): Promise<Directory | null> {
  for (let length = was.length - 1; length >= 0; length -= 1) {
    const directory = await directoryAt(below, was.slice(0, length))
    if (directory !== null) return directory
  }
  return null
}

/** Every directory there is, the ones that changed last first; not all of them once the time is over. */
async function directoriesOf(below: Below, isOver: () => boolean) {
  const found: Directory[] = []
  let isAll = true
  let level: readonly Names[] = [[]]
  while (level.length > 0) {
    const next: Names[] = []
    for (const group of inGroups(level)) {
      if (isOver()) return { found, isAll: false }
      const read = await Promise.all(group.map(names => directoryAt(below, names)))
      isAll &&= !read.includes(null)
      for (const directory of read.filter(each => each !== null)) {
        found.push(directory)
        next.push(...directory.directories)
      }
    }
    level = next
  }
  return { found, isAll }
}

const lastChangedFirst = (one: Directory, other: Directory): number =>
  one.changedNs === other.changedNs ? 0 : one.changedNs > other.changedNs ? -1 : 1

type Found = Readonly<{ names: Names | null; isWhole: boolean }>

async function lookFor(
  below: Below,
  was: Names,
  mark: FileMark,
  isOver: (part: number) => boolean,
): Promise<Found> {
  const among = async (places: Iterable<Names>): Promise<Found> => {
    for (const group of inGroups(places)) {
      if (isOver(1)) return { names: null, isWhole: false }
      const stats = await Promise.all(group.map(names => statAt(below, names)))
      const at = stats.findIndex(stat => stat !== null && markOf(stat) === mark)
      if (at !== -1) return { names: group[at]!, isWhole: true }
    }
    return { names: null, isWhole: true }
  }
  // Where a directory above it was moved, it is still at one of these ends below that one.
  const ends = was.map((_, from) => was.slice(from))
  const beneath = (names: Names) => ends.map(end => [...names, ...end])
  const near = await nearest(below, was)
  const here = await among(
    near === null ? [] : [...near.files, ...near.directories.flatMap(beneath)],
  )
  if (here.names !== null) return here
  const { found, isAll } = await directoriesOf(below, () => isOver(0.5))
  found.sort(lastChangedFirst)
  function* everywhere(): Generator<Names> {
    for (const { names, files } of found) yield* [...beneath(names), ...files]
  }
  const there = await among(everywhere())
  return { ...there, isWhole: there.isWhole && (isAll || there.names !== null) }
}

export async function seekFile(
  at: ContentsAt,
  mark: FileMark,
  now: () => number,
): Promise<ContentsAnswer<FileSought>> {
  const root = await meet({ ...at, path: ROOT_PATH })
  if (root.kind !== 'met') return root
  const began = now()
  const { names, isWhole } = await lookFor(
    { root: at.root, volume: root.stat.dev },
    pathSegments(at.path),
    mark,
    part => now() - began >= SEEK_MS * part,
  )
  const path = names === null ? null : relativePath(names.join('/'))
  return { kind: 'read', value: { path, isWhole } }
}
