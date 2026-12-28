import {
  foldedPath,
  type CheckpointId,
  type LandingId,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { readIn } from '../copies/trouble.ts'
import type { CopyMore, CopyRecord, LandingRecord, RemovalLeft, Taking } from '../copy-txn.ts'
import type { WorkspaceStore } from '../store.ts'
import type { WithCopy } from './dependencies.ts'
import { composed, statesIn, type Trees } from './rounds.ts'
import { stateOf, type FileBetween } from './trees.ts'

export type Counting = Readonly<{
  base: CheckpointId
  left: CheckpointId
  removals: Pick<Taking, 'removalsLeft'>
}>

type Sides = Readonly<{ left: CheckpointId; people: CheckpointId }>
type Has = (path: RelativePath) => ReturnType<typeof stateOf>

/** All that a landing removes. What it wrote by the time it stops is not in the base any more, so of these only the others count. */
export function removalsOf(
  { ask: { landing }, copy, work }: WithCopy,
  files: readonly FileBetween[],
): readonly RemovalLeft[] {
  const all = new Map((work?.removals ?? copy.more.removalsLeft ?? []).map(one => [one.path, one]))
  const spelled = new Map(
    files.flatMap(({ path, to }) => (to === null ? [] : [[foldedPath(path), path]])),
  )
  const names = new Map(
    files.flatMap(({ path, firstName }) => (firstName ? [[firstName, path]] : [])),
  )
  for (const { path, from, to } of files) {
    if (to !== null) continue
    const known = all.get(path)
    const name = names.get(path) ?? spelled.get(foldedPath(path))
    const { landings, as = name } = known?.moved?.isOut === true ? {} : (known ?? {})
    all.set(path, {
      path,
      was: stateOf(from),
      landings: [...new Set([...(landings ?? []), landing])],
      ...(as !== undefined && { as }),
    })
  }
  return [...all.values()]
}

/** Null: whether one of its landings is out is not known any more. */
function standingOf(
  records: ReadonlyMap<LandingId, LandingRecord | null>,
  { landings }: RemovalLeft,
): RemovalLeft['moved'] | null {
  let last: RemovalLeft['moved']
  for (const landing of landings) {
    const record = records.get(landing) ?? null
    if (record === null) return null
    const by = record.now?.isOut === true ? record.now.by : (record.tangle?.by ?? null)
    if (by !== null) return { by, isOut: true }
    if (record.now !== null) last = { by: record.now.by, isOut: false }
  }
  return last
}

/** One that is only spelled otherwise was to be removed where the disk has the two beside each other: else it is one file, and goes on as it is. */
const isBeside = ({ path, as }: RemovalLeft, counted: Has) =>
  as === undefined || foldedPath(as) !== foldedPath(path) || counted(as) !== null

const isNoMore = ({ as }: RemovalLeft, counted: Has, theirs: Has) =>
  as !== undefined && counted(as) !== null && theirs(as) === null

/** A landing that is taken out was never to remove anything: what it had not removed by then stays, and what its copy lacks of it comes back. Brought in again, it is to be removed again, if nobody wrote there since. */
export async function countingOf(
  store: Pick<WorkspaceStore, 'landing'>,
  trees: Trees,
  { origin: { base }, more }: CopyRecord,
  { left, people }: Sides,
): Promise<Counting> {
  const { removalsLeft: all = [] } = more
  if (all.length === 0) return { base, left, removals: {} }
  const paths = [...new Set(all.flatMap(({ path, as = path }) => [path, as]))]
  const [counted, mine, theirs] = await Promise.all(
    [base, left, people].map(async (side): Promise<Has> => {
      const states = await statesIn(trees, side, paths)
      return path => states.get(path) ?? null
    }),
  )
  const records = new Map<LandingId, LandingRecord | null>()
  for (const landing of new Set(all.flatMap(({ landings }) => landings)))
    records.set(landing, readIn(await store.landing(landing)))
  const [stays, goes] = [new Set<RelativePath>(), new Set<RelativePath>()]
  const next: RemovalLeft[] = []
  for (const one of all) {
    const { path, was, moved } = one
    const [now, own, there] = [counted!(path), mine!(path), theirs!(path)]
    const standing = standingOf(records, one)
    const wasOut = moved?.isOut === true
    if (standing === null || (standing?.isOut ?? false) === wasOut) {
      const isGone = !wasOut && now !== null && own === null && isNoMore(one, counted!, theirs!)
      if (isGone) stays.add(path)
      else next.push(one)
      continue
    }
    next.push({ ...one, moved: standing! })
    if (!wasOut && own === null && now !== null && isBeside(one, counted!)) stays.add(path)
    if (wasOut && now === was && own === was && there === was) goes.add(path)
  }
  const without = (side: CheckpointId, those: ReadonlySet<RelativePath>) =>
    composed(trees, side, new Map([...those].map(path => [path, null])))
  return {
    base: await without(base, stays),
    left: await without(left, goes),
    removals: { removalsLeft: next },
  }
}

/** Of what is there again for its line to look at, only what the line does then counts. */
export const withoutThose = (
  { removalsLeft }: Counting['removals'],
  those: ReadonlySet<RelativePath>,
): Counting['removals'] =>
  removalsLeft === undefined
    ? {}
    : { removalsLeft: removalsLeft.filter(({ path }) => !those.has(path)) }

export const stayingIn = (
  { removalsLeft }: Pick<Taking, 'removalsLeft'>,
  more: CopyMore,
): ReadonlySet<RelativePath> => {
  if (removalsLeft === undefined) return new Set()
  const pending = new Set(
    removalsLeft.filter(({ moved }) => moved?.isOut !== true).map(({ path }) => path),
  )
  const was = (more.removalsLeft ?? []).filter(({ moved }) => moved?.isOut !== true)
  return new Set(was.map(({ path }) => path).filter(path => !pending.has(path)))
}
