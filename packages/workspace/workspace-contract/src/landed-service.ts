import type { Access, WorkspaceId } from '@omne-harness/legal-identity'
import type { CheckpointChange } from './copies.ts'
import type { LandedChecked } from './copy-service.ts'
import type { LandingId, LineOfWork } from './copy-values.ts'
import type { InstanceAt, NotReached } from './file-writes.ts'
import type { RelativePath } from './files.ts'
import type { FilesNamed, LandedThere, LandingStop } from './landing-answers.ts'
import type { InstanceId, OperationId } from './values.ts'

/** Lines of one file: `line` counts from one, and `more` were left out after them. */
export type Piece = Readonly<{ line: number; lines: readonly string[]; more: number }>

export type Toward = 'out' | 'in'

/** Who takes out by hand what hangs together with later changes. `sorted`: `landing` is the one that brought it, where it came by one. */
export type Sorting =
  | Readonly<{ kind: 'nobody' }>
  | Readonly<{ kind: 'asked'; line: LineOfWork }>
  | Readonly<{ kind: 'sorted'; line: LineOfWork; atMs: number; landing: LandingId | null }>
  | Readonly<{ kind: 'not-sorted'; line: LineOfWork; reason: string }>

/** `putAside`: what somebody wrote there in the instant it was written, kept by this name and in the source no more. */
export type EntangledAt = Readonly<{
  path: RelativePath
  lines: readonly number[]
  putAside: string | null
}>

export type CouldNot = Readonly<{ toward: Toward; atMs: number; why: LandingStop }>

/** `untilMs`: it can be taken out, or in again, until then; null: no more. `waitsFor`: whose work is written first. */
export type LandingStanding =
  | Readonly<{ kind: 'in'; untilMs: number | null; couldNot: CouldNot | null }>
  | Readonly<{ kind: 'out'; atMs: number; untilMs: number | null; couldNot: CouldNot | null }>
  | Readonly<{ kind: 'going'; toward: Toward; waitsFor: LandedThere | null }>
  | Readonly<{
      kind: 'entangled'
      toward: Toward
      with: readonly LandedThere[]
      places: readonly EntangledAt[]
      why: LandingStop | null
      moved: FilesNamed
      sorting: Sorting
    }>

/** Of another tenant it is told that somebody landed, which files and when, and no more. */
export type LandingTold = Readonly<{
  landing: LandingId
  source: InstanceId
  position: number
  atMs: number
  files: FilesNamed
  isPartly: boolean
  standing: LandingStanding
}> &
  (
    | Readonly<{
        kind: 'own'
        copy: InstanceId | null
        line: LineOfWork | null
        name: string
        about: string
        checked: LandedChecked
        commits: number
        aside: readonly Readonly<{ path: RelativePath; kept: string }>[]
      }>
    | Readonly<{
        kind: 'another-participant'
        checked: LandedChecked['kind']
        mayUndo: boolean
      }>
  )

export type LandingRead = Readonly<{
  landing: LandingTold
  /** Null: what it changed is kept no more. */
  changes: readonly CheckpointChange[] | null
  settled: readonly Readonly<{ path: RelativePath; with: readonly LandedThere[]; now: Piece }>[]
}>

export type LandedFileRead =
  | Readonly<{
      kind: 'file'
      version: string
      bytes: number
      from: number
      part: Uint8Array
    }>
  | Readonly<{ kind: 'link'; to: string }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'too-large'; bytes: number }>
  /** `path`: it changed no such file. `contents`: they are kept no more. */
  | Readonly<{ kind: 'not-found'; what: 'path' | 'contents' }>

export type MoveAsked = Readonly<{
  operation: OperationId
  landing: LandingId
  toward: Toward
  /** The line whose agent asks for it; null: a person does. */
  by: LineOfWork | null
}>
export type LandingMoved = Readonly<{
  kind: 'accepted' | 'no-change' | 'going' | 'entangled' | 'kept-no-more' | 'conflict' | 'unknown'
}>

/** What landed in a source, each once: what took one out or in again is how that one stands. */
export interface WorkspaceLanded<P> {
  /** The latest first; `before`: a position that was told. */
  list(
    access: Access<P>,
    at: InstanceAt,
    asked: Readonly<{ before: number | null; limit: number }>,
  ): Promise<
    Readonly<{ kind: 'read'; landings: readonly LandingTold[]; next: number | null }> | NotReached
  >
  /** By its record alone. */
  told(
    access: Access<P>,
    landing: LandingId,
  ): Promise<
    | Readonly<{ kind: 'read'; value: LandingTold & Readonly<{ workspace: WorkspaceId }> }>
    | NotReached
  >
  read(
    access: Access<P>,
    landing: LandingId,
  ): Promise<Readonly<{ kind: 'read'; value: LandingRead }> | NotReached>
  /** The two sides differ in what this landing brought, and in nothing else. */
  readFile(
    access: Access<P>,
    of: Readonly<{ landing: LandingId; path: RelativePath; side: 'before' | 'after' }>,
    range: Readonly<{ from: number; bytes: number }>,
  ): Promise<Readonly<{ kind: 'read'; value: LandedFileRead }> | NotReached>

  /** It is done by whoever does the landings, before any that waits. The same operation is the same move. */
  move(access: Access<P>, asked: MoveAsked): Promise<LandingMoved | NotReached>
  /** Whether that operation was taken; asked after an answer that was lost. */
  wasAsked(
    access: Access<P>,
    asked: Omit<MoveAsked, 'by'>,
  ): Promise<Readonly<{ kind: 'accepted' | 'not-accepted' | 'conflict' }> | NotReached>

  /** That line takes it out by hand from here on, and is told what to take out. */
  sortOut(
    access: Access<P>,
    of: Readonly<{ operation: OperationId; landing: LandingId; line: LineOfWork }>,
  ): Promise<
    | Readonly<{ kind: 'accepted' | 'no-change' | 'not-entangled' | 'conflict' | 'unknown' }>
    | NotReached
  >
  wasGiven(
    access: Access<P>,
    of: Readonly<{ operation: OperationId; landing: LandingId; line: LineOfWork }>,
  ): Promise<'accepted' | 'not-accepted' | 'unavailable'>
  /** The round of that line is over: whether it took out what it was asked to is seen in the source. */
  sorted(
    access: Access<P>,
    line: LineOfWork,
    of: Readonly<{ landed: LandingId | null; said: string }>,
  ): Promise<'nothing' | 'noted' | 'unavailable'>
}

/** Word that is owed to a session. `askedBy`: who asked for it hears of it by the answer. */
export type LandingWord = Readonly<{
  telling: string
  tenant: string
  line: LineOfWork
  askedBy: LineOfWork | null
  /** That session and no other; null: whoever goes on with the work. */
  to: LineOfWork | null
  what: 'undone' | 'redone' | 'entangled' | 'unfinished'
  landing: LandingTold
  sinceMs: number
}>
/** `told`: that session has it. `nobody`: it goes on with nothing any more, so nobody is told. */
export type WordTaken = Readonly<{ kind: 'told'; line: LineOfWork }> | Readonly<{ kind: 'nobody' }>
