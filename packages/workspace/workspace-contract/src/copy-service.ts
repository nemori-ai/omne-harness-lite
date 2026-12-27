import type { Access, WorkspaceId } from '@omne-harness/legal-identity'
import type { CheckpointChange } from './copies.ts'
import type { CopyRefusal, CopyState } from './copy-states.ts'
import type { LandingId, LineOfWork } from './copy-values.ts'
import type { InstanceAt, NotReached } from './file-writes.ts'
import type { RelativePath } from './files.ts'
import type { CopyWhy, FilesNamed, LandingStop, Rework } from './landing-answers.ts'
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

export type CopyFinished =
  | Readonly<{ kind: 'waiting'; landing: LandingId; ahead: number; check: CheckWanted | null }>
  | Readonly<{ kind: 'ended'; end: LandingEnd }>
  | Readonly<{ kind: 'nothing-to-land' }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>
  | Readonly<{ kind: 'not-permitted' | 'conflict' }>

export type FinishAsked = Readonly<{
  pass: OperationId
  about: string
  uncheckedFor: string | null
}>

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

export type CopyClosed =
  | Readonly<{ kind: 'closed'; copy: CopyView; inSource: FilesNamed | null }>
  | Readonly<{ kind: 'refused'; reason: CopyRefusal }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type CopyLooked =
  | Readonly<{ kind: 'read'; copy: CopyView; changes: readonly CheckpointChange[] }>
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
  | Readonly<{ kind: 'read'; copies: readonly CopyView[] }>
  | Readonly<{ kind: 'not-permitted' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export interface WorkspaceCopies<P> {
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
  look(access: Access<P>, copy: InstanceId): Promise<CopyLooked>

  /** The line says that it is done: what it changed in each of its copies is to land. Asked again by the same `pass`, it goes on. */
  finish(access: Access<P>, line: LineOfWork, asked: FinishAsked): Promise<LineFinishing>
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

  discard(access: Access<P>, copy: InstanceId): Promise<CopyClosed>
}
