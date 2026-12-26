import type { CheckpointId } from '@omne-harness/workspace-contract'
import { SIDES } from '../copies/dependencies.ts'
import { kept } from '../copies/trouble.ts'
import type { AsideKept, CopyRecord } from '../copy-txn.ts'
import type { WorkspaceStore } from '../store.ts'
import { recordSide, type WithCopy } from './dependencies.ts'
import { peopleIn } from './people-files.ts'
import { clashing, withWhatWasRemoved, type Asked } from './rework.ts'
import { composed, statesIn } from './rounds.ts'

export type Sides = Readonly<{ from: CheckpointId; people: CheckpointId; into: CheckpointId }>
export type MergedNow = Readonly<{
  sides: Sides
  left: CheckpointId
  intoCopy: CheckpointId
  rework: Asked | null
  apart: readonly AsideKept[]
}>

export const namesIn = ({ origin }: CopyRecord) => ({
  left: `${SIDES.copy} (${origin.name})`,
  right: SIDES.source,
})

/** Both sides as they are now, and what they make together: `into` for the source, `intoCopy` for the copy. */
export async function mergedNow(
  store: Pick<WorkspaceStore, 'landings'>,
  landing: WithCopy,
): Promise<MergedNow> {
  const { copy, source, inCopy, checkpoints, line } = landing
  const aside = landing.work?.aside ?? []
  const { base } = copy.origin
  const { checkpoint: from } = kept(await recordSide(landing, source, line, base))
  const { checkpoint: people, apart } = await peopleIn(landing, from, aside)
  const recorded = kept(await recordSide(landing, inCopy, line, base))
  const { checkpoint: left, ignoredSince } = recorded
  // What the copy ignores does not come into it, whatever became of it in the source.
  const forCopy = async (into: CheckpointId) =>
    composed(landing, into, await statesIn(landing, left, ignoredSince))
  const names = namesIn(copy)
  const merge = kept(await checkpoints.merge({ base, left, right: people, line, names }))
  if (merge.kind === 'merged' && apart.length === 0) {
    const { checkpoint: into } = merge
    const intoCopy = await forCopy(into)
    return { sides: { from, people, into }, left, intoCopy, rework: null, apart }
  }
  const clashes = merge.kind === 'merged' ? [] : merge.clashes
  const both = { left, people }
  const into =
    merge.kind === 'merged'
      ? merge.checkpoint
      : await withWhatWasRemoved(landing, merge.marked, both, clashes)
  const met = { clashes, aside, apart }
  const rework = await clashing(store, checkpoints, copy.origin, both, met)
  const intoCopy = await forCopy(into)
  return { sides: { from, people, into }, left, intoCopy, rework, apart }
}
