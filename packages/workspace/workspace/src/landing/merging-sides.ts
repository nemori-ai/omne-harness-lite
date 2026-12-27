import {
  foldedPath,
  type CheckpointId,
  type CheckpointMerge,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { SIDES } from '../copies/dependencies.ts'
import { kept } from '../copies/trouble.ts'
import type { AsideKept, CopyRecord, Taking } from '../copy-txn.ts'
import type { WorkspaceStore } from '../store.ts'
import { recordCopy, recordSide, type WithCopy } from './dependencies.ts'
import { peopleIn } from './people-files.ts'
import { countingOf, withoutThose } from './removals.ts'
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
  counting: Pick<Taking, 'base' | 'removalsLeft'>
}>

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
  const { removals, ...ours } = await countingOf(store, landing, copy, both)
  // What the copy ignores does not come into it, whatever became of it in the source.
  const forCopy = async (into: CheckpointId) =>
    (await placed(landing, into, await statesIn(landing, left, ignoredSince))).checkpoint
  const sides = { ...ours, right: people, line, names: namesIn(copy) }
  const merge = kept(await checkpoints.merge(sides))
  if (merge.kind === 'merged' && apart.length === 0) {
    const { checkpoint: into } = merge
    const intoCopy = await forCopy(into)
    const counting = { base: people, ...removals }
    return { sides: { from, people, into }, left, intoCopy, rework: null, apart, counting }
  }
  const clashes = merge.kind === 'merged' ? [] : merge.clashes
  const marked = merge.kind === 'merged' ? merge.checkpoint : merge.marked
  const { into, backAgain } = await withWhatWasRemoved(landing, marked, both, clashes)
  const met = { clashes, aside, apart, backAgain }
  const rework = await clashing(store, checkpoints, copy.origin, both, met)
  const intoCopy = await forCopy(into)
  const base = await countedFrom(landing, { base: ours.base, people }, merge)
  const counting = { base, ...withoutThose(removals, backAgain) }
  return { sides: { from, people, into }, left, intoCopy, rework, apart, counting }
}
