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

export type CheckWanted = Readonly<{
  id: string
  directory: string
  prepare: string | null
  command: string
  timeoutMs: number
}>
export type CheckEnd =
  | Readonly<{ kind: 'passed' }>
  | Readonly<{ kind: 'failed'; brief: string | null; said: string | null }>
  | Readonly<{ kind: 'unchecked'; reason: string }>

export type CopyFinished =
  | Readonly<{ kind: 'waiting'; landing: LandingId; ahead: number; check: CheckWanted | null }>
  | Readonly<{ kind: 'ended'; end: LandingEnd }>
  | Readonly<{ kind: 'nothing-to-land' }>
  | Readonly<{ kind: 'put-off'; reason: string }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>
  | Readonly<{ kind: 'not-permitted' | 'conflict' }>

export type FinishAsked = Readonly<{ pass: OperationId; about: string; run: string }>

export type LandingSaying = Readonly<{ kind: 'put-off' | 'unchecked'; run: string; reason: string }>

export type LineFinished = Readonly<{
  kind: 'asked'
  copies: readonly Readonly<{ copy: InstanceId; source: InstanceId; finished: CopyFinished }>[]
  isOver: boolean
}>

export type LineFinishing =
  | LineFinished
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type StepStood =
  | Readonly<{ copy: InstanceId; checkpoint: CheckpointId; base: CheckpointId }>
  | Readonly<{ copy: InstanceId; missing: string }>

export type TakenEarly =
  | Readonly<{ kind: 'nothing' }>
  | Readonly<{
      kind: 'took'
      brought: Readonly<{ files: FilesNamed; by: readonly LandedThere[] }> | null
      notTaken: readonly (ClashMet & Readonly<{ id: string; theirs: string | null }>)[]
    }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type CopyBroughtBack =
  | Readonly<{ kind: 'open' | 'no-change' | 'not-permitted' | 'conflict' | 'unknown' }>
  | Readonly<{ kind: 'refused'; reason: 'expired' | 'not-built' | 'source-gone' }>
  | Readonly<{ kind: 'too-many'; most: number }>
  | Readonly<{ kind: 'no-room'; missingBytes: number }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type CopyGoneBack =
  /** `going-back`: that is on record, and not every file is as it was then. The rest is done before the next step in it. */
  | Readonly<{ kind: 'gone-back' | 'going-back'; was: StepStood }>
  | Readonly<{ kind: 'unknown' }>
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
  putOff: string | null
}>
export type LineStands =
  | Readonly<{ kind: 'read'; copies: readonly CopyStands[] }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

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
      support: Readonly<{ kind: 'supported' }> | Readonly<{ kind: 'unsupported'; reason: string }>
    }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export interface CopyNews {
  subscribe(workspace: WorkspaceId, changed: () => void): () => void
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
      held?: string
    }>,
    told?: Readonly<{ building?: (now: CopyBuilding) => void; signal?: AbortSignal }>,
  ): Promise<CopiesBuilt>

  list(access: Access<P>, workspace: WorkspaceId): Promise<CopiesListed>
  mayLook(access: Access<P>, workspace: WorkspaceId): Promise<boolean | 'unavailable'>
  readonly news: CopyNews
  look(access: Access<P>, copy: InstanceId): Promise<CopyLooked>

  among(
    access: Access<P>,
    instances: readonly InstanceId[],
  ): Promise<readonly InstanceId[] | 'unavailable'>
  stand(access: Access<P>, copy: InstanceId): Promise<StepStood>
  takeIn(
    access: Access<P>,
    line: LineOfWork,
    copy: InstanceId,
    signal: AbortSignal,
  ): Promise<TakenEarly>

  /** The line says that it is done: what it changed in each of its copies is to land. Asked again by the same `pass`, it goes on. Of what was built `held`, which says why, nothing lands before a person let it, and they are asked no more about writing it. */
  finish(access: Access<P>, line: LineOfWork, asked: FinishAsked): Promise<LineFinishing>
  say(
    access: Access<P>,
    line: LineOfWork,
    saying: LandingSaying,
  ): Promise<'said' | 'no-copy' | 'unavailable'>
  letLand(access: Access<P>, line: LineOfWork): Promise<'let' | 'no-copy' | 'unavailable'>
  checked(
    access: Access<P>,
    line: LineOfWork,
    of: Readonly<{ copy: InstanceId; id: string; isPrepared: boolean; end: CheckEnd }>,
  ): Promise<'taken' | 'unavailable'>
  /** The attempt is over, or whichever there is. A landing on record is written to its end all the same. */
  callAway(access: Access<P>, line: LineOfWork, pass: OperationId | null): Promise<void>
  stands(access: Access<P>, line: LineOfWork): Promise<LineStands>

  tell(access: Access<P>, instance: InstanceId): Promise<CopyTold | null | 'unavailable'>

  discard(access: Access<P>, copy: InstanceId, operation?: OperationId): Promise<CopyClosed>
  bringBack(access: Access<P>, copy: InstanceId, operation?: OperationId): Promise<CopyBroughtBack>
  /** Asked before the first thing it does in that round: a copy that closed by itself is there again, and how its copies were in the round before is kept no more. */
  beginRound(
    access: Access<P>,
    line: LineOfWork,
    run: string,
  ): Promise<'none' | 'reopened' | 'unavailable'>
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
  wasAsked(
    access: Access<P>,
    asked: AskedOfCopy,
  ): Promise<'done' | 'not-done' | 'conflict' | 'unavailable'>
}
