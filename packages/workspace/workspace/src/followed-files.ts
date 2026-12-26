import type { ChangedFile, RelativePath, TouchedHere } from '@omne-harness/workspace-contract'
import { isIn, type Settled } from './file-finding.ts'
import type { ChangeRecord } from './txn.ts'

/** A file the reader knows, by where it is now; `from` is where the reader knew it, if others moved it since. */
type Tracked = Readonly<{ file: TouchedHere; from: RelativePath | null; isGone: boolean }>
type TrackedFiles = Map<RelativePath, Tracked>
export type Followed = Readonly<{
  known: ReadonlyMap<RelativePath, TouchedHere>
  tracked: TrackedFiles
  told: Set<RelativePath>
}>

/** The change of a record that touches what the reader knows: how it knew the first such file, and where they were and are. */
export type Met = Readonly<{
  file: ChangedFile
  known: TouchedHere
  at: readonly RelativePath[]
  now: readonly RelativePath[]
}>

const followedOf = (files: readonly TouchedHere[]): Followed => ({
  known: new Map(files.map(file => [file.path, file])),
  tracked: new Map(files.map(file => [file.path, { file, from: null, isGone: file.isGone }])),
  told: new Set(),
})

function follow({ known, tracked }: Followed, path: RelativePath, to: RelativePath): RelativePath {
  const { file } = tracked.get(path)!
  const before = known.get(path)
  if (before === undefined) tracked.delete(path)
  else tracked.set(path, { file: before, from: null, isGone: true })
  const there = tracked.get(to)
  // It knows of a file there already, and how that was later than this.
  if (there === undefined || there.isGone)
    tracked.set(to, { file, from: to === file.path ? null : file.path, isGone: false })
  return to
}

export function metIn(
  change: ChangeRecord,
  followed: Followed,
  isNews: (file: TouchedHere) => boolean,
): readonly Met[] {
  const { tracked } = followed
  return change.files.flatMap((file): Met[] => {
    const place = file.kind === 'moved' ? file.from : file.path
    const of = [...tracked].filter(
      ([path, each]) =>
        (file.kind === 'written' ? path === place : isIn(path, place)) && isNews(each.file),
    )
    const [first] = of
    if (first === undefined) return []
    const now = of.map(([path, each]) => {
      if (file.kind === 'moved')
        return follow(followed, path, `${file.path}${path.slice(place.length)}` as RelativePath)
      tracked.set(path, { ...each, isGone: file.kind === 'removed' })
      return path
    })
    return [{ file, known: first[1].file, at: of.map(([path]) => path), now }]
  })
}

/** Whether a change is news of a file: none before it was touched, and of those it passed over only what came after it was known last. */
export const newsFrom =
  (start: number, { late }: Pick<Settled, 'late'>) =>
  (change: ChangeRecord) =>
  ({ path, sinceMs, knownMs }: TouchedHere): boolean =>
    change.position > start
      ? change.atMs >= Math.floor(sinceMs)
      : late.has(path) && change.atMs > Math.floor(knownMs)

/** Without those that cannot be read where they are now: nothing is told of these until they can be. */
export async function readable(
  files: readonly TouchedHere[],
  start: number,
  settled: Settled,
): Promise<Followed> {
  const all = followedOf(files)
  for (const change of settled.changes) metIn(change, all, newsFrom(start, settled)(change))
  const busy = new Set<RelativePath>()
  for (const [path, { from }] of all.tracked)
    if ((await settled.look(path)).kind === 'passing') busy.add(path).add(from ?? path)
  const left = files.filter(({ path }) => !busy.has(path))
  // With one left out, another may be the one that is there now.
  return left.length === files.length ? followedOf(files) : readable(left, start, settled)
}
