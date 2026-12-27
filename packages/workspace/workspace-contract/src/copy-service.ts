import type { Access, WorkspaceId } from '@omne-harness/legal-identity'
import type { CheckpointChange } from './copies.ts'
import type { CopyDetail, CopyPlace } from './copy-detail.ts'
import type { CopyRefusal, CopyState } from './copy-states.ts'
import type { WorkspaceLanded } from './landed-service.ts'
import type { CheckpointId, LandingId, LineOfWork } from './copy-values.ts'
import type { InstanceAt, NotReached } from './file-writes.ts'
import type { RelativePath } from './files.ts'
import type {
  ClashMet,
  CopyWhy,
  FilesNamed,
  LandedThere,
  LandingStop,
  Rework,
} from './landing-answers.ts'
import type { InstanceId, OperationId } from './values.ts'

export type RootOfWork = InstanceAt & Readonly<{ isReadOnly: boolean }>

export type RootInCopy = Readonly<{
  of: RootOfWork
  copy: InstanceId | null
  below: RelativePath
  directory: string
}>

export type CopyView = Readonly<{
  copy: InstanceId
  workspace: WorkspaceId
  source: InstanceId
  line: LineOfWork
  name: string
  state: CopyState
  why: CopyWhy | null
  directory: string
  changedAtMs: number
}>

export type CopyLeftOut = Readonly<{
  source: InstanceId
  repositories: readonly RelativePath[]
  notBrought: readonly RelativePath[]
}>

export type CopyNotBuilt =
  | Readonly<{ why: 'unsupported'; reason: string }>
  | Readonly<{ why: 'settings-unreadable'; file: RelativePath; reason: string }>
  | Readonly<{ why: 'no-room'; missingBytes: number }>
  | Readonly<{ why: 'too-many'; most: number; oldest: readonly CopyView[] }>
  | Readonly<{ why: 'stopped' }>
  | Readonly<{ why: 'bad-request' }>

export type CopiesBuilt =
  | Readonly<{
      kind: 'built'
      roots: readonly RootInCopy[]
      leftOut: readonly CopyLeftOut[]
      prepare: readonly Readonly<{ copy: InstanceId; command: string }>[]
    }>
  | Readonly<{ kind: 'refused'; refusal: CopyNotBuilt }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'unknown'; operation: OperationId }>
  | NotReached

export type CopyBuilding = Readonly<{
  source: InstanceId
  at: 'recording' | 'laying-out' | 'bringing'
}>

export type LandingEnd =
  | Readonly<{ kind: 'landed'; landing: LandingId }>
  | Readonly<{
      kind: 'sent-back'
      rework: Rework
      isInPlace: boolean
      timesSentBack: number
    }>
  | Readonly<{ kind: 'stopped'; stop: LandingStop; landing: LandingId | null }>
  | Readonly<{ kind: 'called-away' }>

/** What the session of the line runs in its copy before it can land. `id`: this one run, whoever asks again. */
export type CheckWanted = Readonly<{
  id: string
  directory: string
  prepare: string | null
  command: string
  timeoutMs: number
}>
export type CheckEnd =
  | Readonly<{ kind: 'passed' }>
  | Readonly<{ kind: 'failed'; brief: string | null; said: string }>
  | Readonly<{ kind: 'unchecked'; reason: string }>

/** `put-off`: the agent said that it is not to land this round. */
export type CopyFinished =
  | Readonly<{ kind: 'waiting'; landing: LandingId; ahead: number; check: CheckWanted | null }>
  | Readonly<{ kind: 'ended'; end: LandingEnd }>
  | Readonly<{ kind: 'nothing-to-land' }>
  | Readonly<{ kind: 'put-off'; reason: string }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>
  | Readonly<{ kind: 'not-permitted' | 'conflict' }>

/** `run`: the round that is ending. What the agent said of its landing holds for the one it said it in alone. */
export type FinishAsked = Readonly<{ pass: OperationId; about: string; run: string }>

/** `put-off`: it is not to land this round. `unchecked`: it lands although the check could not be run. */
export type LandingSaying = Readonly<{ kind: 'put-off' | 'unchecked'; run: string; reason: string }>

/** Every source of a line in turn, always in the same order: the first that has not landed is the last one asked. */
export type LineFinished = Readonly<{
  kind: 'asked'
  copies: readonly Readonly<{ copy: InstanceId; source: InstanceId; finished: CopyFinished }>[]
  isOver: boolean
}>

export type LineFinishing =
  | LineFinished
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** How the files of a copy were before a step, and what they were counted from then, or why that is not known. */
export type StepStood =
  | Readonly<{ copy: InstanceId; checkpoint: CheckpointId; base: CheckpointId }>
  | Readonly<{ copy: InstanceId; missing: string }>

/** What of the source came into a copy while its line works. `id`: the same as long as the other side of the clash is. */
export type TakenEarly =
  | Readonly<{ kind: 'nothing' }>
  | Readonly<{
      kind: 'took'
      brought: Readonly<{ files: FilesNamed; by: readonly LandedThere[] }> | null
      notTaken: readonly (ClashMet & Readonly<{ id: string; theirs: string | null }>)[]
    }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** `no-change`: it is no closed one. */
export type CopyBroughtBack =
  | Readonly<{ kind: 'open' | 'no-change' | 'not-permitted' | 'conflict' | 'unknown' }>
  | Readonly<{ kind: 'refused'; reason: 'expired' | 'not-built' | 'source-gone' }>
  | Readonly<{ kind: 'too-many'; most: number }>
  | Readonly<{ kind: 'no-room'; missingBytes: number }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** `was`: how it was before, so that this can be gone back on. */
export type CopyGoneBack =
  | Readonly<{ kind: 'gone-back'; was: StepStood }>
  | Readonly<{
      kind: 'refused'
      reason: 'not-built' | 'landing' | 'partly-in-source' | 'closed' | 'never-went-back'
    }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type CopyContinued =
  | Readonly<{ kind: 'done' | 'no-change' | 'not-permitted' | 'conflict' | 'unknown' }>
  | Readonly<{ kind: 'refused'; reason: 'closed' | 'not-built' | 'landing' | 'round-running' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** What was asked of a copy under a name of its own. `line`: for `continue` alone. */
export type AskedOfCopy = Readonly<{
  operation: OperationId
  what: 'discard' | 'bring-back' | 'continue'
  copy: InstanceId
  line?: LineOfWork
}>

export type CopyClosed =
  | Readonly<{ kind: 'closed'; copy: CopyView; inSource: FilesNamed | null }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** `repositories`: made in it, and never taken into the source. `changes`: null where it cannot be read, with why. */
export type CopyLooked =
  | Readonly<{
      kind: 'read'
      copy: CopyDetail
      changes: readonly CheckpointChange[] | Readonly<{ unread: string }>
      repositories: FilesNamed
      places: readonly CopyPlace[]
    }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type LandedChecked =
  | Readonly<{ kind: 'passed'; command: string }>
  | Readonly<{ kind: 'no-check' }>
  | Readonly<{ kind: 'unchecked'; reason: string }>

/** `repositories`: made in the copy by whoever worked there; a landing never takes them. `isUnseen`: the last landing stopped and nobody could see how far it came. `putAside`: what others wrote while it did, as its record tells. */
export type CopyStands = Readonly<{
  copy: CopyView
  sourceAt: string
  landed: Readonly<{ files: FilesNamed; checked: LandedChecked | null; isUnseen: boolean }>
  left: FilesNamed | Readonly<{ unread: string }>
  repositories: FilesNamed
  putAside: Readonly<{ landing: LandingId; files: FilesNamed }> | null
  /** Why the agent did not let it land at the end of its last round. */
  putOff: string | null
}>
export type LineStands =
  | Readonly<{ kind: 'read'; copies: readonly CopyStands[] }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** What whoever works in a copy is to know of it. `notHere`: ignored in the source, and not taken along. */
export type CopyTold = Readonly<{
  copy: InstanceId
  workspace: WorkspaceId
  source: InstanceId
  name: string
  directory: string
  notHere: FilesNamed
  prepare: string | null
  check: string | null
}>

export type CopiesListed =
  | Readonly<{
      kind: 'read'
      copies: readonly CopyDetail[]
      /** Whether this machine can make any at all, and why not. */
      support: Readonly<{ kind: 'supported' }> | Readonly<{ kind: 'unsupported'; reason: string }>
    }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

/** Tells that a copy or a landing of a workspace may have changed, and no more: whoever hears it reads again. */
export interface CopyNews {
  subscribe(workspace: WorkspaceId, changed: () => void): () => void
  /** Another process may have written: of which workspace is not known here. */
  changedElsewhere(): void
}

export interface WorkspaceCopies<P> {
  readonly landed: WorkspaceLanded<P>

  build(
    access: Access<P>,
    asked: Readonly<{
      operation: OperationId
      line: LineOfWork
      name: string
      roots: readonly RootOfWork[]
    }>,
    told?: Readonly<{ building?: (now: CopyBuilding) => void; signal?: AbortSignal }>,
  ): Promise<CopiesBuilt>

  list(access: Access<P>, workspace: WorkspaceId): Promise<CopiesListed>
  mayLook(access: Access<P>, workspace: WorkspaceId): Promise<boolean | 'unavailable'>
  readonly news: CopyNews
  look(access: Access<P>, copy: InstanceId): Promise<CopyLooked>

  /** Which of these are copies of the tenant that somebody can work in now. */
  among(
    access: Access<P>,
    instances: readonly InstanceId[],
  ): Promise<readonly InstanceId[] | 'unavailable'>
  /** It fails nothing: whoever works goes on without it. */
  stand(access: Access<P>, copy: InstanceId): Promise<StepStood>
  /** What the source has since comes into the copy of that line, but for what clashes: that waits for the landing. */
  takeIn(
    access: Access<P>,
    line: LineOfWork,
    copy: InstanceId,
    signal: AbortSignal,
  ): Promise<TakenEarly>

  /** The line says that it is done: what it changed in each of its copies is to land. Asked again by the same `pass`, it goes on. */
  finish(access: Access<P>, line: LineOfWork, asked: FinishAsked): Promise<LineFinishing>
  /** Of each copy of the line, for the end of that round. The later word takes the place of the earlier. */
  say(
    access: Access<P>,
    line: LineOfWork,
    saying: LandingSaying,
  ): Promise<'said' | 'no-copy' | 'unavailable'>
  /** What came of a check that was wanted. Said again, or of one that nobody waits for any more, it changes nothing. */
  checked(
    access: Access<P>,
    line: LineOfWork,
    of: Readonly<{ copy: InstanceId; id: string; isPrepared: boolean; end: CheckEnd }>,
  ): Promise<'taken' | 'unavailable'>
  /** The attempt is over, or whichever there is. A landing on record is written to its end all the same. */
  callAway(access: Access<P>, line: LineOfWork, pass: OperationId | null): Promise<void>
  stands(access: Access<P>, line: LineOfWork): Promise<LineStands>

  /** Null for what is no copy, or is one of nobody any more. */
  tell(access: Access<P>, instance: InstanceId): Promise<CopyTold | null | 'unavailable'>

  discard(access: Access<P>, copy: InstanceId, operation?: OperationId): Promise<CopyClosed>
  /** The same copy, with what it had last. A session that has it attached goes on in it. */
  bringBack(access: Access<P>, copy: InstanceId, operation?: OperationId): Promise<CopyBroughtBack>
  /** Those of the line that went by themselves, once all in them had landed: somebody works on. */
  reopen(access: Access<P>, line: LineOfWork): Promise<'none' | 'reopened' | 'unavailable'>
  /** Its files alone: nothing is taken back that was sent, or is in the source already. */
  goBack(
    access: Access<P>,
    copy: InstanceId,
    to: Readonly<{ checkpoint: CheckpointId; base: CheckpointId }> | 'before-it-went-back',
  ): Promise<CopyGoneBack>
  /** From here on the copy is of that line, which lands what is in it. Not while a round of the one it is of goes on. */
  continueWith(
    access: Access<P>,
    copy: InstanceId,
    line: LineOfWork,
    operation?: OperationId,
  ): Promise<CopyContinued>
  /** Whether it was done; asked after an answer that was lost. */
  wasAsked(
    access: Access<P>,
    asked: AskedOfCopy,
  ): Promise<'done' | 'not-done' | 'conflict' | 'unavailable'>
}
