import type { CheckpointId, FileClash, RelativePath } from '@omne-harness/workspace-contract'
import { kept } from '../copies/trouble.ts'
import type { RoundCheckpoints } from '../copy-txn.ts'
import type { Trees } from './rounds.ts'

/** What is left of a checkpoint without these rounds, taken out from the last to the first. What clashes on the way is as it is there. */
export async function takenOut(
  { checkpoints, line }: Trees,
  from: CheckpointId,
  rounds: readonly RoundCheckpoints[],
): Promise<Readonly<{ into: CheckpointId; clashes: readonly FileClash[] }>> {
  let into = from
  const clashes = new Map<RelativePath, FileClash>()
  for (const { before, after } of rounds.toReversed()) {
    const merge = kept(await checkpoints.merge({ base: after, left: into, right: before, line }))
    into = merge.kind === 'merged' ? merge.checkpoint : merge.clean
    if (merge.kind === 'clashing') merge.clashes.forEach(each => clashes.set(each.path, each))
  }
  return { into, clashes: [...clashes.values()] }
}
