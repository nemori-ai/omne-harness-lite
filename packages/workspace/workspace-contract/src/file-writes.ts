import type { Access } from '@omne-harness/legal-identity'
import type { FileMerge } from './copies.ts'
import type { ChangeAuthor } from './file-changes.ts'
import type {
  ContentVersion,
  FileAt,
  FilePart,
  FileRefusal,
  FilesAnswer,
  RelativePath,
} from './files.ts'

export type WriteName = Readonly<{ id: string; atMs: number }>

export const WRITE_BOUNDS = Object.freeze({
  contentBytes: 4 * 1024 * 1024,
  partBytes: 512 * 1024,
  parts: 1024,
})

export type Seen =
  | Readonly<{ kind: 'file'; version: ContentVersion }>
  | Readonly<{ kind: 'directory'; modifiedMs: number }>

export type GivenContent =
  | Readonly<{ kind: 'whole'; bytes: Uint8Array }>
  | Readonly<{ kind: 'parts'; count: number; version: ContentVersion }>

export type FileWrite =
  | Readonly<{ kind: 'put'; content: GivenContent; over: ContentVersion | 'absent' }>
  | Readonly<{ kind: 'make-directory' }>
  | Readonly<{ kind: 'move'; to: string; seen: Seen }>
  | Readonly<{ kind: 'remove'; seen: Seen }>

export type NotReached = Exclude<FilesAnswer<never>, { kind: 'read' | 'absent' | 'refused' }>

export type WriteRefusal = FileRefusal | 'name-taken' | 'wrong-digest' | 'cannot-check-content'

type Refused<R> = Readonly<{ kind: 'refused'; reason: R }>

/** Each is read by its name. `leftover`: of an earlier change that was stopped midway, whoever wrote it. */
export type PutAside = Readonly<{ overwritten: string | null; leftover: string | null }>

/** Of the disk, or of what keeps the content written over: when some of that is let go, or how large a file it takes. */
export type NoRoom =
  | Readonly<{ what: 'disk' }>
  | Readonly<{ what: 'overwritten'; freesAtMs: number }>
  | Readonly<{ what: 'too-large-to-keep'; mostBytes: number }>

/** What became of a write that was taken up. Only `written` and `unknown` may have changed anything. */
export type WriteEnd =
  | (Readonly<{ kind: 'written'; version: ContentVersion | null }> & PutAside)
  /** `present` is null when there is no file. `overwritten`: what another wrote into the new content before it was taken back. */
  | Readonly<{
      kind: 'conflict'
      path: RelativePath
      present: ContentVersion | null
      overwritten: string | null
    }>
  | Readonly<{ kind: 'absent' }>
  | Refused<WriteRefusal>
  | Readonly<{ kind: 'full'; room: NoRoom }>
  | (Readonly<{ kind: 'unknown' }> & PutAside)
  | NotReached

/** Whether it was done before cannot be told. A name given after `afterMs` can be. */
export type Forgotten = Readonly<{ kind: 'forgotten'; afterMs: number }>

/** Its name was given later than it is where it came: nothing is kept of it, and it goes again under another name. */
export type Ahead = Readonly<{ kind: 'ahead'; nowMs: number }>

export type ContentRole = 'content' | 'base' | 'left' | 'right'
export type PartsWanted =
  | Readonly<{ kind: 'parts-missing'; of: ContentRole; missing: readonly number[] }>
  | Readonly<{ kind: 'parts-unseen'; of: ContentRole }>

export type WriteAnswer =
  | WriteEnd
  | Forgotten
  | Ahead
  | PartsWanted
  | Readonly<{ kind: 'asked-before' }>

export type WriteFate =
  | Readonly<{ kind: 'ended'; end: WriteEnd }>
  | Readonly<{ kind: 'never-seen' }>
  | Forgotten
  | Refused<'bad-request'>
  | NotReached

export type InstanceAt = Omit<FileAt, 'path'>

export type ContentPart = Readonly<{
  of: ContentRole
  index: number
  version: ContentVersion
  bytes: Uint8Array
}>

export type PartAnswer =
  | Readonly<{ kind: 'held' | 'other-bytes' | 'busy' }>
  | Readonly<{ kind: 'too-late' }>
  | Refused<'bad-request' | 'wrong-digest'>
  | NotReached

export type FilesToMerge = Readonly<Record<'base' | 'left' | 'right', GivenContent>>

export type FilesMerged =
  | (Omit<Extract<FileMerge, { kind: 'merged' }>, 'content'> &
      Readonly<{ version: ContentVersion; bytes: number }>)
  | Exclude<FileMerge, { kind: 'merged' | 'unavailable' }>

export type MergeAnswer =
  | FilesMerged
  | PartsWanted
  | Refused<'bad-request' | 'wrong-digest' | 'too-large'>
  | NotReached

export type OverwrittenHere = Readonly<{
  id: string
  path: RelativePath
  version: ContentVersion
  atMs: number
}>
export type OverwrittenPart = FilePart & Readonly<{ path: RelativePath; atMs: number }>

export interface WorkspaceFileWrites<P> {
  write(
    access: Access<P>,
    at: FileAt,
    name: WriteName,
    asked: FileWrite,
    by?: ChangeAuthor,
  ): Promise<WriteAnswer>
  fate(access: Access<P>, at: InstanceAt, name: WriteName): Promise<WriteFate>
  sendPart(
    access: Access<P>,
    at: InstanceAt,
    name: WriteName,
    part: ContentPart,
  ): Promise<PartAnswer>
  merge(
    access: Access<P>,
    at: InstanceAt,
    name: WriteName,
    contents: FilesToMerge,
  ): Promise<MergeAnswer>
}

export type ContentsWrite =
  | Readonly<{
      kind: 'put'
      bytes: Uint8Array
      over: ContentVersion | 'absent'
      program?: Readonly<{ was: boolean; becomes: boolean }>
    }>
  | Readonly<{ kind: 'make-directory' }>
  | Readonly<{ kind: 'move'; to: RelativePath; seen: Seen }>
  | Readonly<{ kind: 'remove'; seen: Seen }>

export type ContentsWritten =
  | Exclude<WriteEnd, { kind: 'not-permitted' | 'instance-unavailable' }>
  | Readonly<{ kind: 'replaced' }>
