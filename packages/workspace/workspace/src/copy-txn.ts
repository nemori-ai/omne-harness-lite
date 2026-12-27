import type {
  CheckEnd,
  CheckpointId,
  ClashMet,
  CopyOrigin,
  CopyState,
  CopyWhy,
  DirectoryKind,
  FilesNamed,
  InstanceId,
  LandedChecked,
  LandedThere,
  LandingId,
  LandingLimits,
  LandingQueue,
  LineOfWork,
  OperationId,
  RelativePath,
  Rework,
  SetAside,
} from '@omne-harness/workspace-contract'

export type CopyRecord = Readonly<{
  copy: InstanceId
  workspace: string
  origin: CopyOrigin
  branch: string | null
  directory: string
  as: DirectoryKind
  state: CopyState
  why: CopyWhy | null
  last: CheckpointId | null
  changedAtMs: number
  isCleared: boolean
  more: CopyMore
}>

/** What it clashed in last, until that is in the source: `own` as the copy had it before both sides were in it. */
export type ClashHeld = Readonly<{
  clashes: readonly ClashMet[]
  own: CheckpointId
  source: CheckpointId
}>

export type Brought = Readonly<{ files: FilesNamed; by: readonly LandedThere[] }>

export type CopyMark = Readonly<{ atMs: number }> &
  (
    | (Readonly<{ kind: 'took'; notTaken: readonly ClashMet[] }> & Brought)
    | Readonly<{ kind: 'sent-back'; why: Rework['kind'] }>
    | Readonly<{ kind: 'landed'; landing: LandingId }>
  )

const MARKS_KEPT = 50
export const withMark = ({ marks, ...more }: CopyMore, mark: CopyMark): CopyMore => ({
  ...more,
  marks: [...marks, mark].slice(-MARKS_KEPT),
})

/** `prepared`: how the copy was when the system last had it prepared; null: never. `marks`: what happened to it, the earliest first. */
export type CopyMore = Readonly<{
  startedAtMs: number
  prepared: CheckpointId | null
  clash: ClashHeld | null
  /** All it clashed in since something of it landed last. */
  settling: readonly ClashMet[]
  marks: readonly CopyMark[]
}>

/** What the copy itself holds in the store of the checkpoints, whatever else does. */
export const heldBy = ({ origin, last, more }: CopyRecord): ReadonlySet<CheckpointId> =>
  new Set(
    [
      origin.start,
      origin.base,
      last,
      more.prepared,
      more.clash?.own ?? null,
      more.clash?.source ?? null,
    ].filter(each => each !== null),
  )

export type LandingTerms = LandingLimits &
  Readonly<{ checkMs: number; keepMs: number; awayMs: number }>

/** What the source brought is on its way into the copy: from how the copy was, to how it is to be. After a stop it goes on from here. */
export type Taking = Readonly<{
  left: CheckpointId
  into: CheckpointId
  base: CheckpointId
  rework: Readonly<{ cause: string; asked: Rework }> | null
  sinceMs?: number
  /** What of it did not clash. */
  brought: Brought | null
}>

export type LandingAsk = Readonly<{
  copy: InstanceId
  landing: LandingId
  /** The one attempt of a run to come to its end that asked last; null once it was answered. */
  pass: OperationId | null
  terms: LandingTerms
  about: string
  uncheckedFor: string | null
  askedAtMs: number
  taking: Taking | null
  check?: CheckAsked | null
}>

/** `end` is null while the session of the line has not told what came of it. */
export type CheckAsked = Readonly<{
  id: string
  checkpoint: CheckpointId
  prepare: string | null
  command: string
  askedAtMs: number
  /** Whoever does the landings waits no longer to hear of it. */
  untilMs: number
  end: CheckEnd | null
}>

export type UndoAsk = Readonly<{
  operation: OperationId
  landing: LandingId
  of: LandingId
  tenant: string
  keepMs: number
  askedAtMs: number
}>

/** What a landing worked out is held in the store of the checkpoints until whoever does the landings has let go of it. */
export type LandingOver = Readonly<{ landing: LandingId; workspace: string }>

export type SourceStanding = Readonly<{
  source: InstanceId
  queue: LandingQueue
  asks: readonly LandingAsk[]
  undoings: readonly UndoAsk[]
  over: readonly LandingOver[]
}>

export type CheckedBy = LandedChecked

export type RoundCheckpoints = Readonly<{ before: CheckpointId; after: CheckpointId }>

export type AsideKept = SetAside & Readonly<{ kept: string }>

/** On record before the first file is written. What is to be written is what differs between `seen` and `into`. */
export type WorkInHand = Readonly<{
  source: InstanceId
  landing: LandingId
  at: 'writing' | 'between'
  seen: CheckpointId
  people: CheckpointId
  into: CheckpointId
  aside: readonly AsideKept[]
  /** By its name, all that was put aside since this is on record and was looked at: none of it is taken in twice. */
  lookedAt: readonly string[]
  rounds: readonly RoundCheckpoints[]
  roundsInBase?: number
  hasWritten: boolean
  isUnseen?: true
  /** What the copy is counted from if it ends here, half done: with what was put aside not in it, so that it still comes. */
  baseIfStopped: CheckpointId | null
  files: FilesNamed
  checked: CheckedBy
  recordedAtMs: number
}>

export type LandingRecord = Readonly<{
  landing: LandingId
  workspace: string
  source: InstanceId
  position: number
  tenant: string
  copy: InstanceId | null
  line: LineOfWork | null
  name: string
  about: string
  undoes: LandingId | null
  isPartly: boolean
  checked: CheckedBy
  rounds: readonly RoundCheckpoints[]
  files: FilesNamed
  isUnseen?: true
  putAside: readonly Readonly<{ path: RelativePath; kept: string }>[]
  /** What it clashed in on its way, and the agent settled. */
  settled: readonly ClashMet[]
  timesSentBack: number
  askedAtMs: number
  recordedAtMs: number
  endedAtMs: number
  keptUntilMs: number
  isLetGo?: true
}>

export type OwedTelling = Readonly<{
  telling: string
  source: InstanceId
  landing: LandingId
  tenant: string
  line: LineOfWork
  what: 'undone' | 'entangled' | 'unfinished'
  sinceMs: number
}>

export const landingDueMs = ({ isLetGo, keptUntilMs, endedAtMs }: LandingRecord): number =>
  isLetGo === true ? keptUntilMs + (keptUntilMs - endedAtMs) : keptUntilMs

export interface CopyTxn {
  copy(copy: string): CopyRecord | null
  insertCopy(record: CopyRecord): void
  updateCopy(record: CopyRecord): void
  openCopiesOf(tenant: string): number
  openCopiesIn(workspace: string): number

  standing(source: string): SourceStanding | null
  putStanding(standing: SourceStanding, dueMs: number | null): void
  workInHand(source: string): WorkInHand | null
  putWork(work: WorkInHand): void
  endWork(source: string): void

  landing(landing: string): LandingRecord | null
  undoingOf(landing: string): LandingRecord | null
  latestLanding(source: string): number
  insertLanding(record: LandingRecord): void
  updateLanding(record: LandingRecord): void
  forgetLanding(landing: string): void
  forgetCopy(copy: string): void
  insertTelling(telling: OwedTelling): void
  endTelling(telling: string): void
}
