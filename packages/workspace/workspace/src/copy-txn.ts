import type {
  CheckEnd,
  CouldNot,
  EntangledAt,
  CopyInTheWay,
  CopyMark,
  Toward,
  CheckpointId,
  ClashMet,
  CopyOrigin,
  CopyState,
  CopyWhy,
  DirectoryKind,
  FileState,
  FilesNamed,
  Handing,
  InstanceId,
  LandedChecked,
  LandedThere,
  LandingId,
  LandingLimits,
  LandingQueue,
  LandingSaying,
  LandingStop,
  Lodging,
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

export type RemovalLeft = Readonly<{
  path: RelativePath
  was: FileState
  as?: RelativePath
  landings: readonly LandingId[]
  moved?: Readonly<{ by: LandingId; isOut: boolean }>
}>

export type ClashHeld = Readonly<{
  clashes: readonly ClashMet[]
  own: CheckpointId
  source: CheckpointId
}>

export type SaidOfLanding = LandingSaying & Readonly<{ atMs: number }>

export type Brought = Readonly<{ files: FilesNamed; by: readonly LandedThere[] }>

export function alsoBrought(
  one: Brought | null | undefined,
  other: Brought | null,
): Brought | null {
  if (one == null || other === null) return one ?? other
  const first = [...new Set([...one.files.first, ...other.files.first])]
  const untold = [one, other].reduce((sum, { files }) => sum + files.count - files.first.length, 0)
  const by = new Map([...one.by, ...other.by].map(each => [JSON.stringify(each), each]))
  return {
    files: { count: first.length + untold, first: first.slice(0, 20) },
    by: [...by.values()],
  }
}

const MARKS_KEPT = 50
export const withMark = ({ marks, ...more }: CopyMore, mark: CopyMark): CopyMore => ({
  ...more,
  marks: [...marks, mark].slice(-MARKS_KEPT),
})

const placesOf = (clashes: readonly ClashMet[]) =>
  JSON.stringify(clashes.map(({ path, kind, lines }) => [path, kind, lines]))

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
  isClashUntold?: boolean
  taking: Taking | null
  said: SaidOfLanding | null
  held?: string
  isLet?: true
  wentBack: Readonly<{ checkpoint: CheckpointId; base: CheckpointId }> | null
  lodging: Lodging
  run?: string
  /** What came with it beside its checkpoint, and its agent removed: it does not come again. */
  notBrought?: readonly RelativePath[]
  settling: readonly ClashMet[]
  removalsLeft?: readonly RemovalLeft[]
  /** What came in while its line was at work. Where no check says whether it goes together, the line looks at it once, before it lands. */
  unlooked?: Brought | null
  marks: readonly CopyMark[]
}>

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

export type Taking = Readonly<{
  left: CheckpointId
  into: CheckpointId
  base: CheckpointId
  rework: Readonly<{ cause: string; asked: Rework }> | null
  sinceMs?: number
  brought: Brought | null
  notTaken?: readonly ClashMet[]
  toldApart?: readonly string[]
  removalsLeft?: readonly RemovalLeft[]
  by?: LandingId
}>

export const withoutTaking = ({ taking, ...more }: CopyMore): CopyMore => ({
  ...more,
  taking: null,
  removalsLeft: taking?.removalsLeft ?? more.removalsLeft ?? [],
})

const CLASHES_KEPT = 30
export const alsoClashing = (
  known: readonly ClashMet[],
  met: readonly ClashMet[],
): readonly ClashMet[] =>
  [...new Map([...known, ...met].map(clash => [clash.path, clash])).values()].slice(-CLASHES_KEPT)

export const withUntold = (more: CopyMore, clash: ClashHeld | null): CopyMore =>
  clash === null
    ? more
    : {
        ...more,
        clash,
        isClashUntold: true,
        settling: alsoClashing(more.settling, clash.clashes),
      }

export const clashingWith = ({ clashes, source }: ClashHeld): Rework => ({
  kind: 'clashing',
  clashes,
  count: clashes.length,
  source,
})

export type TakingNamed = Pick<Taking, 'left' | 'into'>
export const isHalfIn = ({ more: { taking } }: CopyRecord, named: TakingNamed): boolean =>
  taking?.left === named.left && taking.into === named.into

export type LandingSpent = Readonly<{
  turnAtMs: number | null
  takingInMs: number
  checkingMs: number
}>

export type LandingAsk = Readonly<{
  copy: InstanceId
  landing: LandingId
  pass: OperationId | null
  terms: LandingTerms
  about: string
  uncheckedFor: string | null
  askedAtMs: number
  check?: CheckAsked | null
  spent?: LandingSpent
}>

export type CheckAsked = Readonly<{
  id: string
  checkpoint: CheckpointId
  prepare: string | null
  command: string
  askedAtMs: number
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
  seen: CheckpointId | null
  isUnseen?: true
}> &
  Handing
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
  lookedAt: readonly string[]
  rounds: readonly RoundCheckpoints[]
  roundsInBase?: number
  hasWritten: boolean
  isUnseen?: true
  isGivingBack?: true
  baseIfStopped: CheckpointId | null
  files: FilesNamed
  removals?: readonly RemovalLeft[]
  checked: CheckedBy
  recordedAtMs: number
}>

export type LandingRecord = Readonly<{
  spent?: LandingSpent
  landing: LandingId
  workspace: string
  source: InstanceId
  position: number
  tenant: string
  copy: InstanceId | null
  line: LineOfWork | null
  name: string
  about: string
  branch: string | null
  undoes: LandingId | null
  root: LandingId | null
  now: Readonly<{
    by: LandingId
    isOut: boolean
    atMs: number
    keptUntilMs: number
    notThere?: FilesNamed
  }> | null
  tangle: Tangle | null
  couldNot: CouldNot | null
  isPartly: boolean
  checked: CheckedBy
  rounds: readonly RoundCheckpoints[]
  files: FilesNamed
  isUnseen?: true
  putAside: readonly Readonly<{ path: RelativePath; kept: string }>[]
  settled: readonly ClashMet[]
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
  askedBy: LineOfWork | null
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
