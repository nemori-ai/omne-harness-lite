import type {
  CheckpointId,
  CopyOrigin,
  CopyState,
  InstanceId,
  LandingId,
  LandingLimits,
  LandingQueue,
  LineOfWork,
  OperationId,
  RelativePath,
  SetAside,
} from '@omne-harness/workspace-contract'

export type CopyRecord = Readonly<{
  copy: InstanceId
  workspace: string
  origin: CopyOrigin
  /** Of the source when the copy was made, when it had one. */
  branch: string | null
  directory: string
  state: CopyState
  /** Why it is as it is, when something else was wanted. */
  reason: string | null
  /** What it held when it was closed. */
  last: CheckpointId | null
  changedAtMs: number
}>

/** Taken from the settings of the tenant when its line says it is done, and kept until that landing ends. */
export type LandingTerms = LandingLimits & Readonly<{ checkMs: number; keepMs: number }>

export type LandingAsk = Readonly<{
  copy: InstanceId
  landing: LandingId
  /** The one attempt of a run to come to its end that asked last; null once it was answered. */
  pass: OperationId | null
  terms: LandingTerms
  about: string
  /** The agent wants it landed although it could not be checked, for this reason. */
  uncheckedFor: string | null
  askedAtMs: number
}>

export type UndoAsk = Readonly<{
  operation: OperationId
  landing: LandingId
  of: LandingId
  tenant: string
  keepMs: number
  askedAtMs: number
}>

export type SourceStanding = Readonly<{
  source: InstanceId
  queue: LandingQueue
  asks: readonly LandingAsk[]
  undoings: readonly UndoAsk[]
}>

export type CheckedBy =
  | Readonly<{ kind: 'passed'; command: string }>
  | Readonly<{ kind: 'no-check' }>
  | Readonly<{ kind: 'unchecked'; reason: string }>

/** The source before and after the writing of one round: which files it wrote is what differs. */
export type RoundCheckpoints = Readonly<{ before: CheckpointId; after: CheckpointId }>

/** Which files, for whoever reads of it: how many, and the first of them. */
export type FilesNamed = Readonly<{ count: number; first: readonly RelativePath[] }>

/** On record before the first file is written. What is to be written is what differs between `seen` and `into`. */
export type WorkInHand = Readonly<{
  source: InstanceId
  landing: LandingId
  /** The source as it was looked at, and as it would be without this landing. */
  seen: CheckpointId
  people: CheckpointId
  into: CheckpointId
  aside: readonly SetAside[]
  rounds: readonly RoundCheckpoints[]
  hasWritten: boolean
  files: FilesNamed
  checked: CheckedBy
  recordedAtMs: number
}>

export type LandingRecord = Readonly<{
  landing: LandingId
  source: InstanceId
  /** Counts the landings and undoings of one source. */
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
  timesSentBack: number
  askedAtMs: number
  recordedAtMs: number
  endedAtMs: number
  keptUntilMs: number
}>

/** Someone is owed word of it, and is told by the same identity until they took it. */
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
  /** Those not closed, of workspaces the tenant is related to. */
  openCopiesOf(tenant: string): number
  openCopiesIn(workspace: string): number

  standing(source: string): SourceStanding | null
  /** `dueMs`: when there is something to do for it next; null for nothing. */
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
