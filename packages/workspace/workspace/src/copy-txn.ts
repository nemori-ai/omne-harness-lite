import type {
  CheckEnd,
  CouldNot,
  EntangledAt,
  CopyInTheWay,
  CopyMark,
  Sorting,
  Toward,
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
  LandingSaying,
  LandingStop,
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

export type SaidOfLanding = LandingSaying & Readonly<{ atMs: number }>

export type Brought = Readonly<{ files: FilesNamed; by: readonly LandedThere[] }>

const MARKS_KEPT = 50
export const withMark = ({ marks, ...more }: CopyMore, mark: CopyMark): CopyMore => ({
  ...more,
  marks: [...marks, mark].slice(-MARKS_KEPT),
})

const placesOf = (clashes: readonly ClashMet[]) =>
  JSON.stringify(clashes.map(({ path, kind, lines }) => [path, kind, lines]))

/** What came in, and what clashed and did not. The same clash as the last time, with nothing beside it, is no news. */
export function withTaken(
  more: CopyMore,
  brought: Brought | null,
  notTaken: readonly ClashMet[],
  atMs: number,
): CopyMore {
  if (brought === null) {
    const last = more.marks.findLast(({ kind }) => kind === 'took')
    const known = last?.kind === 'took' ? last.notTaken : []
    if (placesOf(known) === placesOf(notTaken)) return more
  }
  const files = brought ?? { files: { count: 0, first: [] }, by: [] }
  return withMark(more, { kind: 'took', atMs, ...files, notTaken })
}

/** `prepared`: how the copy was when the system last had it prepared; null: never. `marks`: what happened to it, the earliest first. */
export type CopyMore = Readonly<{
  startedAtMs: number
  prepared: CheckpointId | null
  clash: ClashHeld | null
  /** Of the source, on its way in while the line works. */
  taking: Taking | null
  /** What the agent said of its landing, for the run it said it in alone. */
  said: SaidOfLanding | null
  /** How it was before it last went back. */
  wentBack: Readonly<{ checkpoint: CheckpointId; base: CheckpointId }> | null
  /** Its directory is being taken away since then, or laid out once more; null: neither. */
  goingAtMs: number | null
  backAtMs: number | null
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
      more.wentBack?.checkpoint ?? null,
      more.wentBack?.base ?? null,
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

/** `root`: the landing it is about. `of`: what is taken back now, that landing or the latest that took it out or in. */
export type UndoAsk = Readonly<{
  operation: OperationId
  landing: LandingId
  root: LandingId
  of: LandingId
  toward: Toward
  tenant: string
  /** The line that asked for it; null: a person did. */
  by: LineOfWork | null
  keepMs: number
  awayMs: number
  askedAtMs: number
}>

/** What came later hangs together with it, so it is taken out by hand. `moved` was through before that was met, and `by` is the record of it. */
export type Tangle = Readonly<{
  toward: Toward
  atMs: number
  by: LandingId | null
  with: readonly LandedThere[]
  places: readonly EntangledAt[]
  why: LandingStop | null
  moved: FilesNamed
  /** The source as it was when that was met: what is done by hand is seen beside it. */
  seen: CheckpointId | null
  sorting: Sorting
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
  /** It puts back what somebody wrote in the instant the last round did, and is no end of itself. */
  isGivingBack?: true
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
  /** Its copy was of this branch, and it is taken out of no other. */
  branch: string | null
  undoes: LandingId | null
  /** Of what takes one out or in: which that is about. Null: it is one itself, and the next three tell how it stands. */
  root: LandingId | null
  now: Readonly<{ by: LandingId; isOut: boolean; atMs: number; keptUntilMs: number }> | null
  tangle: Tangle | null
  couldNot: CouldNot | null
  isPartly: boolean
  checked: CheckedBy
  rounds: readonly RoundCheckpoints[]
  files: FilesNamed
  isUnseen?: true
  putAside: readonly Readonly<{ path: RelativePath; kept: string }>[]
  /** What it clashed in on its way, and the agent settled. */
  settled: readonly ClashMet[]
  /** Made in the copy, on no branch: files alone landed. */
  commits: number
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
  /** Who asked for it hears of it by the answer. */
  askedBy: LineOfWork | null
  /** It is that session's to do; null: whoever goes on with the work is found out when it is sent. */
  to: LineOfWork | null
  what: 'undone' | 'redone' | 'entangled' | 'unfinished'
  sinceMs: number
}>

export const landingDueMs = ({ isLetGo, keptUntilMs, endedAtMs }: LandingRecord): number =>
  isLetGo === true ? keptUntilMs + (keptUntilMs - endedAtMs) : keptUntilMs

export interface CopyTxn {
  copy(copy: string): CopyRecord | null
  insertCopy(record: CopyRecord): void
  updateCopy(record: CopyRecord): void
  openCopiesOf(tenant: string): number
  openCopiesIn(workspace: string, askedBy: string): readonly CopyInTheWay[]

  standing(source: string): SourceStanding | null
  putStanding(standing: SourceStanding, dueMs: number | null): void
  workInHand(source: string): WorkInHand | null
  putWork(work: WorkInHand): void
  endWork(source: string): void

  landing(landing: string): LandingRecord | null
  latestLanding(source: string): number
  insertLanding(record: LandingRecord): void
  updateLanding(record: LandingRecord): void
  forgetLanding(landing: string): void
  forgetCopy(copy: string): void
  telling(telling: string): OwedTelling | null
  insertTelling(telling: OwedTelling): void
  endTelling(telling: string): void
}
