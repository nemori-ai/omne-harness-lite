import type {
  ChangeAuthor,
  CheckpointId,
  Checkpoints,
  InstanceId,
  LandingId,
  LandingPermits,
  LandingStop,
} from '@omne-harness/workspace-contract'
import type { CopyDeps } from '../copies/dependencies.ts'
import type { Place } from '../copies/places.ts'
import { kept, ofCopy } from '../copies/trouble.ts'
import type { CopyRecord, LandingAsk, WorkInHand } from '../copy-txn.ts'

export type LandingDeps = Pick<
  CopyDeps,
  | 'store'
  | 'types'
  | 'authority'
  | 'copies'
  | 'directories'
  | 'now'
  | 'diagnose'
  | 'contents'
  | 'changes'
> &
  Readonly<{ permits: LandingPermits }>

/** What is written into a source, by a landing or by taking one out again. What it works out is held by a line of its own until it ends. */
export type Placing = Readonly<{
  landing: LandingId
  at: InstanceId
  by: ChangeAuthor
  branch: string | null
  work: WorkInHand | null
  checkpoints: Checkpoints
  line: string
}>
/** The landing that has the place. */
export type InPlace = Placing & Readonly<{ ask: LandingAsk; copy: CopyRecord }>
export type Landing = InPlace & Readonly<{ source: Place }>
export type WithCopy = Landing & Readonly<{ inCopy: Place }>
/** A copy that something is written into, by a landing or before one. */
export type InCopy = Pick<WithCopy, 'checkpoints' | 'copy' | 'line' | 'inCopy'>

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
  { checkpoints, copy }: Readonly<{ checkpoints: Checkpoints; copy?: CopyRecord }>,
  { root, as }: Place,
  line: string,
  beside?: CheckpointId,
) => {
  const asked = { directory: root.root, as, line, ...(copy && { leftOutLike: copy.directory }) }
  return checkpoints.record({ ...asked, ...(beside && { beside }) })
}
