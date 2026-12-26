import type {
  CheckpointId,
  Checkpoints,
  CopyChecks,
  LandingPermits,
  LandingStop,
  WorkspaceContents,
  WorkspaceFileChanges,
} from '@omne-harness/workspace-contract'
import type { CopyDeps } from '../copies/dependencies.ts'
import type { Place } from '../copies/places.ts'
import { kept, ofCopy } from '../copies/trouble.ts'
import type { CopyRecord, LandingAsk, WorkInHand } from '../copy-txn.ts'

export type LandingDeps = Pick<
  CopyDeps,
  'store' | 'types' | 'authority' | 'copies' | 'directories' | 'now' | 'diagnose'
> &
  Readonly<{
    contents: Pick<
      WorkspaceContents,
      'read' | 'stat' | 'look' | 'list' | 'write' | 'overwrittenSince' | 'readOverwritten'
    >
    changes: Pick<WorkspaceFileChanges<never>, 'record' | 'missed'>
    permits: LandingPermits
    checks: CopyChecks
  }>

/** The landing that has the place. What it works out is held by a line of its own until it ends. */
export type InPlace = Readonly<{
  ask: LandingAsk
  copy: CopyRecord
  work: WorkInHand | null
  checkpoints: Checkpoints
  line: string
}>
export type Landing = InPlace & Readonly<{ source: Place }>
export type WithCopy = Landing & Readonly<{ inCopy: Place }>

export class Stop extends Error {
  readonly stop: LandingStop
  constructor(stop: LandingStop) {
    super(stop.kind)
    this.stop = stop
  }
}

export const recordCopy = (
  landing: Pick<Landing, 'checkpoints' | 'copy'>,
  ...asked: [place: Place, line: string, beside?: CheckpointId]
) => ofCopy(async () => kept(await recordSide(landing, ...asked)))

export const recordSide = (
  { checkpoints, copy }: Pick<Landing, 'checkpoints' | 'copy'>,
  { root, as }: Place,
  line: string,
  beside?: CheckpointId,
) => {
  const asked = { directory: root.root, as, line, leftOutLike: copy.directory }
  return checkpoints.record({ ...asked, ...(beside && { beside }) })
}
