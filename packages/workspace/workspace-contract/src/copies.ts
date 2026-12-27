import type { LineSpan } from '@omne-harness/line-changes'
import type { CheckpointId, ClashKind } from './copy-values.ts'
import type { RelativePath } from './files.ts'

export type FileVersions = Readonly<{ base: Uint8Array; left: Uint8Array; right: Uint8Array }>

export type ChangedLines = Readonly<{ base: LineSpan; left: LineSpan; right: LineSpan }>

export type ChangeSide = 'left' | 'right' | 'both'

export type FileMerge =
  | Readonly<{
      kind: 'merged'
      content: Uint8Array
      changes: readonly (ChangedLines & Readonly<{ by: ChangeSide; merged: LineSpan }>)[]
    }>
  | Readonly<{
      kind: 'overlapping'
      overlaps: readonly ChangedLines[]
      changes: readonly (ChangedLines & Readonly<{ by: ChangeSide }>)[]
    }>
  | Readonly<{ kind: 'not-lines' }>
  | Readonly<{ kind: 'unsupported'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** The one merge engine of the system: whatever is merged by lines is merged by it, so the same lines overlap everywhere. */
export interface FileMerger {
  mergeFile(versions: FileVersions): Promise<FileMerge>
}

export type CopyTrouble =
  | Readonly<{ kind: 'unsupported'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>
  | Readonly<{ kind: 'gone'; checkpoint: CheckpointId }>

export type HoldingLine = string

/** `identity`: of the directory itself, whatever is in it. `beside`: what an earlier laying out or taking away left there. */
export type SeenAt = Readonly<{ identity: string | null; beside: readonly string[] }>

export type DirectoryKind = 'plain' | 'working-copy'

export type Recorded = Readonly<{
  kind: 'recorded'
  checkpoint: CheckpointId
  repositoriesLeftOut: readonly RelativePath[]
  repositoriesWithWork: readonly RelativePath[]
  /** `repositoriesWithWork`: of those left out, not a submodule that is as its commit says. `ignoredSince`: files of `beside` that are there and ignored now. To ignore one is not to remove it, so each is as it is in that one. */
  ignoredSince: readonly RelativePath[]
}>

export type CopyLaid =
  | Readonly<{ kind: 'laid'; commit: string | null }>
  | Readonly<{ kind: 'occupied' }>

export type CopyTakenDown = Readonly<{ kind: 'taken-down'; registration: 'none' | 'held' }>

export type CheckpointFile = Readonly<{
  state: string
  isExecutable: boolean
  isLink: boolean
}>

export type CheckpointChange =
  | Readonly<{ kind: 'added'; path: RelativePath; after: CheckpointFile }>
  | Readonly<{
      kind: 'changed'
      path: RelativePath
      before: CheckpointFile
      after: CheckpointFile
    }>
  | Readonly<{ kind: 'removed'; path: RelativePath; before: CheckpointFile }>
  | Readonly<{
      kind: 'renamed'
      from: RelativePath
      path: RelativePath
      before: CheckpointFile
      after: CheckpointFile
    }>

export type FileClash = Readonly<{
  path: RelativePath
  kind: ClashKind
  lines: readonly ChangedLines[] | null
}>

export type CheckpointMerge =
  | Readonly<{ kind: 'merged'; checkpoint: CheckpointId }>
  | Readonly<{
      kind: 'clashing'
      clashes: readonly FileClash[]
      clean: CheckpointId
      marked: CheckpointId
    }>

export type FileInPlace = Readonly<{ path: RelativePath }> &
  (
    | Readonly<{ kind: 'as-in'; checkpoint: CheckpointId }>
    | Readonly<{ kind: 'content'; bytes: Uint8Array; isExecutable: boolean }>
    | Readonly<{ kind: 'state'; state: string | null }>
  )

export type CheckpointRead =
  | Readonly<{ kind: 'file'; bytes: Uint8Array; isExecutable: boolean }>
  | Readonly<{ kind: 'link'; to: string }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'too-large'; bytes: number }>

/** The checkpoints of one workspace. Nothing here changes a repository of the user, but for the list of its working copies. */
export interface Checkpoints {
  record(
    asked: Readonly<{
      directory: string
      as: DirectoryKind
      line: HoldingLine
      beside?: CheckpointId
      leavesRepositoriesOut?: true
      leftOutLike?: string
    }>,
    signal?: AbortSignal,
  ): Promise<Recorded | CopyTrouble>
  lay(
    asked: Readonly<{
      checkpoint: CheckpointId
      directory: string
      of: string | null
    }>,
  ): Promise<CopyLaid | CopyTrouble>
  /** From then on no checkpoint of that directory has these files, whatever is ignored there. Nor has one that is recorded `leftOutLike` it. Those that are in `unlessIn` come by a checkpoint or not at all: they go from there again, and are not left out. */
  leaveOut(
    asked: Readonly<{
      directory: string
      as: DirectoryKind
      paths: readonly RelativePath[]
      unlessIn?: CheckpointId
    }>,
  ): Promise<Readonly<{ kind: 'left-out' }> | CopyTrouble>
  /** What was left out of its checkpoints and is not there any more. Of a directory that is gone, that alone. */
  leftOutGone(
    directory: string,
  ): Promise<Readonly<{ kind: 'told'; paths: readonly RelativePath[] }> | CopyTrouble>
  /** What is at a place now, for whoever is about to take it away. */
  standingAt(directory: string): Promise<(Readonly<{ kind: 'seen' }> & SeenAt) | CopyTrouble>
  /** Taking down what is not there, or only half, is done as well. Asked again, it tries the registration again. Nothing goes but what was `seen`, which is moved out of the way before the first file of it does; without it, what is there now. */
  takeDown(directory: string, seen?: SeenAt): Promise<CopyTakenDown | CopyTrouble>
  /** Where one is laid out that is to come to this place: another for each token. */
  besideOf(directory: string, token: string): string
  /** Laid out at `beside`, it comes to `directory` whole, in one step. */
  moveIn(
    asked: Readonly<{ beside: string; directory: string }>,
  ): Promise<Readonly<{ kind: 'moved' | 'occupied' }> | CopyTrouble>
  compare(
    from: CheckpointId,
    to: CheckpointId,
  ): Promise<Readonly<{ kind: 'compared'; changes: readonly CheckpointChange[] }> | CopyTrouble>
  merge(
    asked: Readonly<{
      base: CheckpointId
      left: CheckpointId
      right: CheckpointId
      line: HoldingLine
      names?: Readonly<{ left: string; right: string }>
    }>,
  ): Promise<CheckpointMerge | CopyTrouble>
  compose(
    asked: Readonly<{ into: CheckpointId; files: readonly FileInPlace[]; line: HoldingLine }>,
  ): Promise<Readonly<{ kind: 'composed'; checkpoint: CheckpointId }> | CopyTrouble>
  read(
    checkpoint: CheckpointId,
    path: RelativePath,
    mostBytes: number,
  ): Promise<CheckpointRead | CopyTrouble>
  sizes(
    states: readonly string[],
  ): Promise<
    Readonly<{ kind: 'sized'; sizes: readonly number[] }> | Exclude<CopyTrouble, { kind: 'gone' }>
  >
  contents(
    states: readonly string[],
    mostBytes: number,
  ): Promise<
    | Readonly<{ kind: 'contents'; contents: readonly (Uint8Array | null)[] }>
    | Exclude<CopyTrouble, { kind: 'gone' }>
  >
  withLine(
    checkpoint: CheckpointId,
    beginning: string,
    paths: readonly RelativePath[],
  ): Promise<Readonly<{ kind: 'found'; paths: readonly RelativePath[] }> | CopyTrouble>
  bytesIn(
    checkpoint: CheckpointId,
    beside: CheckpointId | null,
  ): Promise<Readonly<{ kind: 'counted'; bytes: number }> | CopyTrouble>
  /** Into a directory that was laid out here, over what is there: for what no write on a condition can make. */
  layFiles(
    asked: Readonly<{
      checkpoint: CheckpointId
      directory: string
      paths: readonly RelativePath[]
    }>,
  ): Promise<Readonly<{ kind: 'laid' }> | CopyTrouble>
  isAfter(
    directory: string,
    commits: Readonly<{ earlier: string; later: string }>,
  ): Promise<Readonly<{ kind: 'told'; isAfter: boolean }> | Exclude<CopyTrouble, { kind: 'gone' }>>
  commitsIn(
    directory: string,
  ): Promise<Readonly<{ kind: 'told'; commits: number }> | Exclude<CopyTrouble, { kind: 'gone' }>>
  hold(
    line: HoldingLine,
    checkpoints: readonly CheckpointId[],
  ): Promise<Readonly<{ kind: 'held' }> | CopyTrouble>
  release(
    line: HoldingLine,
    checkpoints?: readonly CheckpointId[],
  ): Promise<Readonly<{ kind: 'released' }> | CopyTrouble>
  reclaim(): Promise<Readonly<{ kind: 'reclaimed'; bytes: number }> | CopyTrouble>
}

export interface CopyStore extends FileMerger {
  support(): Promise<Readonly<{ kind: 'supported' }> | Exclude<CopyTrouble, { kind: 'gone' }>>
  checkpointsOf(workspace: string): Checkpoints
}
