import {
  foldedPath,
  type CheckpointId,
  type CheckpointMerge,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { SIDES } from '../copies/dependencies.ts'
import { kept, readIn } from '../copies/trouble.ts'
import type { AsideKept, CopyRecord, Renamed, Taking } from '../copy-txn.ts'
import type { WorkspaceStore } from '../store.ts'
import { recordCopy, recordSide, type WithCopy } from './dependencies.ts'
import { peopleIn } from './people-files.ts'
import { clashing, withWhatWasRemoved, type Asked } from './rework.ts'
import { composed, placed, statesIn, type Trees } from './rounds.ts'
import { between, stateOf } from './trees.ts'

export type Sides = Readonly<{ from: CheckpointId; people: CheckpointId; into: CheckpointId }>
export type MergedNow = Readonly<{
  sides: Sides
  left: CheckpointId
  intoCopy: CheckpointId
  rework: Asked | null
  apart: readonly AsideKept[]
  counting: CountedFrom
}>

type CountedFrom = Pick<Taking, 'base' | 'renamedHalfway'>
type Counted = Readonly<{ base: CheckpointId; people: CheckpointId }>

/** Of what did not come into the copy it has only its own, so that is counted from where it was, and is still to come. */
export async function countedWithout(
  trees: Trees,
  { base, people }: Counted,
  paths: readonly RelativePath[],
): Promise<CheckpointId> {
  // Of a file that one side only spells otherwise, the other name is told as well.
  const names = new Set(paths.map(foldedPath))
  const still = (await between(trees.checkpoints, base, people)).filter(({ path }) =>
    names.has(foldedPath(path)),
  )
  return composed(trees, people, new Map(still.map(({ path, from }) => [path, stateOf(from)])))
}

/** What the copy is counted from once it has what came of the two. Of a file and a directory by one name it has only its own: they meet again until one of them has another name. */
export async function countedFrom(
  trees: Trees,
  counted: Counted,
  merge: CheckpointMerge,
): Promise<CheckpointId> {
  const clashes = merge.kind === 'merged' ? [] : merge.clashes
  const met = clashes.filter(({ kind }) => kind === 'file-and-directory')
  return countedWithout(
    trees,
    counted,
    met.map(({ path }) => path),
  )
}

export const namesIn = ({ origin }: CopyRecord) => ({
  left: `${SIDES.copy} (${origin.name})`,
  right: SIDES.source,
})

/** A file that landed under another name only halfway, and was taken out again under that one, was never taken away under its first: it is counted as if it had landed whole. */
export async function baseOf(
  store: Pick<WorkspaceStore, 'landing'>,
  trees: Trees,
  { origin: { base }, more: { renamedHalfway: renames = [] } }: CopyRecord,
  { left, people }: Readonly<{ left: CheckpointId; people: CheckpointId }>,
): Promise<CountedFrom> {
  if (renames.length === 0) return { base }
  const paths = [...new Set(renames.flatMap(({ from, to }) => [from, to]))]
  const [counted, mine, theirs] = await Promise.all(
    [base, left, people].map(side => statesIn(trees, side, paths)),
  )
  const has = (side: typeof counted, path: RelativePath) => (side?.get(path) ?? null) !== null
  const out = new Set<string>()
  for (const landing of new Set(renames.map(each => each.landing))) {
    const record = readIn(await store.landing(landing))
    if (record?.now?.isOut === true || (record?.tangle ?? null) !== null) out.add(landing)
  }
  const isKept = ({ from, to, landing }: Renamed) =>
    has(counted, to) && !has(mine, from) && has(mine, to) && (!has(theirs, to) || out.has(landing))
  const first = renames.filter(isKept)
  if (first.length === 0) return { base }
  const without = new Map(first.map(({ from }) => [from, null] as const))
  return {
    base: await composed(trees, base, without),
    renamedHalfway: renames.filter(each => !first.includes(each)),
  }
}

/** Both sides as they are now, and what they make together: `into` for the source, `intoCopy` for the copy. */
export async function mergedNow(
  store: Pick<WorkspaceStore, 'landings' | 'landing'>,
  landing: WithCopy,
): Promise<MergedNow> {
  const { copy, source, inCopy, checkpoints, line } = landing
  const aside = landing.work?.aside ?? []
  const { checkpoint: from } = kept(await recordSide(landing, source, line, copy.origin.base))
  const { checkpoint: people, apart } = await peopleIn(landing, from, aside)
  const recorded = await recordCopy(landing, inCopy, line, copy.origin.base)
  const { checkpoint: left, ignoredSince } = recorded
  const both = { left, people }
  const { base, ...names } = await baseOf(store, landing, copy, both)
  // What the copy ignores does not come into it, whatever became of it in the source.
  const forCopy = async (into: CheckpointId) =>
    (await placed(landing, into, await statesIn(landing, left, ignoredSince))).checkpoint
  const sides = { base, left, right: people, line, names: namesIn(copy) }
  const merge = kept(await checkpoints.merge(sides))
  if (merge.kind === 'merged' && apart.length === 0) {
    const { checkpoint: into } = merge
    const intoCopy = await forCopy(into)
    const counting = { base: people, ...names }
    return { sides: { from, people, into }, left, intoCopy, rework: null, apart, counting }
  }
  const clashes = merge.kind === 'merged' ? [] : merge.clashes
  const marked = merge.kind === 'merged' ? merge.checkpoint : merge.marked
  const { into, backAgain } = await withWhatWasRemoved(landing, marked, both, clashes)
  const met = { clashes, aside, apart, backAgain }
  const rework = await clashing(store, checkpoints, copy.origin, both, met)
  const intoCopy = await forCopy(into)
  const counting = { base: await countedFrom(landing, { base, people }, merge), ...names }
  return { sides: { from, people, into }, left, intoCopy, rework, apart, counting }
}
