import type { CheckpointId, CopyWhy, FilesNamed } from '@omne-harness/workspace-contract'
import type { CopyRecord } from '../copy-txn.ts'
import { lineOf, type CopyDeps } from './dependencies.ts'
import { kept } from './trouble.ts'

const NAMED = 20

export type Last = Readonly<{ checkpoint: CheckpointId; leftOut: FilesNamed | null }>

/** What a copy holds, by its directory alone: it does not matter whether its tenant is still here. Null when that is gone. */
export const createLastOf =
  ({ copies, directories }: Pick<CopyDeps, 'copies' | 'directories'>) =>
  async (record: CopyRecord, isToGo: boolean): Promise<Last | null> => {
    const { directory, as, workspace, copy, origin } = record
    if (record.why?.kind === 'not-built' || record.state.kind === 'building') return null
    if (!(await directories.isThere(directory))) return null
    const checkpoints = copies.checkpointsOf(workspace)
    const asked = {
      directory,
      line: lineOf.copy(copy),
      beside: origin.base,
      ...(isToGo && { leavesRepositoriesOut: true as const }),
    }
    const first = await checkpoints.record({ ...asked, as })
    // Its repository may be away for good, so what is there is kept by its files alone.
    const { checkpoint, repositoriesWithWork: paths } =
      first.kind === 'recorded' || as === 'plain'
        ? kept(first)
        : kept(await checkpoints.record({ ...asked, as: 'plain' }))
    const leftOut = { count: paths.length, first: paths.slice(0, NAMED) }
    return { checkpoint, leftOut: paths.length === 0 ? null : leftOut }
  }

/** Nobody asked for that one to go, and a repository in it would be nowhere else. */
export const isKeptFor = (why: CopyWhy | null, last: Last | null): boolean =>
  why?.kind === 'all-landed' && last !== null && last.leftOut !== null

export const withLeftOut = <Y extends CopyWhy | null>(why: Y, last: Last | null): Y | CopyWhy =>
  why?.kind === 'discarded' && last?.leftOut ? { ...why, repositoriesNotKept: last.leftOut } : why
