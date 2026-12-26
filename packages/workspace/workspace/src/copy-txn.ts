import type {
  CheckpointId,
  CopyOrigin,
  CopyState,
  CopyWhy,
  DirectoryKind,
  FilesNamed,
  InstanceId,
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
}>

export type LandingTerms = LandingLimits &
  Readonly<{ checkMs: number; keepMs: number; awayMs: number }>

/** What the source brought is on its way into the copy: from how the copy was, to how it is to be. After a stop it goes on from here. */
export type Taking = Readonly<{
  left: CheckpointId
  into: CheckpointId
  base: CheckpointId
  rework: Readonly<{ cause: string; asked: Rework }> | null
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

export type CheckedBy =
  | Readonly<{ kind: 'passed'; command: string }>
  | Readonly<{ kind: 'no-check' }>
  | Readonly<{ kind: 'unchecked'; reason: string }>

export type RoundCheckpoints = Readonly<{ before: CheckpointId; after: CheckpointId }>

export type AsideKept = SetAside & Readonly<{ kept: string }>

/** On record before the first file is written. What is to be written is what differs between `seen` and `into`. */
export type WorkInHand = Readonly<{
  source: InstanceId
  landing: LandingId
  /** `between`: the last round is over and among the rounds, and the source is to be looked at again. */
  at: 'writing' | 'between'
  seen: CheckpointId
  people: CheckpointId
  into: CheckpointId
  aside: readonly AsideKept[]
  rounds: readonly RoundCheckpoints[]
  hasWritten: boolean
  /** What the copy is counted from if it ends here, half done: with what was put aside not in it, so that it still comes. */
  baseIfStopped: CheckpointId | null
  files: FilesNamed
  checked: CheckedBy
  recordedAtMs: number
}>

export type LandingRecord = Readonly<{
  landing: LandingId
  source: InstanceId
  position: number
  tenant: string
  line: LineOfWork | null
  name: string
  about: string
  undoes: LandingId | null
  isPartly: boolean
  checked: CheckedBy
  rounds: readonly RoundCheckpoints[]
  files: FilesNamed
  putAside: readonly Readonly<{ path: RelativePath; kept: string }>[]
  timesSentBack: number
  askedAtMs: number
  recordedAtMs: number
  endedAtMs: number
  keptUntilMs: number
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
  insertTelling(telling: OwedTelling): void
  endTelling(telling: string): void
}
