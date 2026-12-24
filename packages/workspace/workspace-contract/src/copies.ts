export type FileVersions = Readonly<{ base: Uint8Array; left: Uint8Array; right: Uint8Array }>

/** So many lines, after the first `start` of them; none is a place between two lines. A last line without an end counts. */
export type LineSpan = Readonly<{ start: number; count: number }>

export type ChangedLines = Readonly<{ base: LineSpan; left: LineSpan; right: LineSpan }>

export type ChangeSide = 'left' | 'right' | 'both'

/** `changes` come in the order of the lines. What stands in no change is the same in every content. */
export type FileMerge =
  | Readonly<{
      kind: 'merged'
      content: Uint8Array
      changes: readonly (ChangedLines & Readonly<{ by: ChangeSide; merged: LineSpan }>)[]
    }>
  /** Both sides changed the same lines, or lines with none between them, each in its own way. */
  | Readonly<{
      kind: 'overlapping'
      overlaps: readonly ChangedLines[]
      changes: readonly (ChangedLines & Readonly<{ by: ChangeSide }>)[]
    }>
  | Readonly<{ kind: 'not-lines' }>
  /** There is no engine here, and will be none until someone installs one. */
  | Readonly<{ kind: 'unsupported'; reason: string }>
  | Readonly<{ kind: 'unavailable'; reason: string }>

/** The one merge engine of the system: whatever is merged by lines is merged by it, so the same lines overlap everywhere. */
export interface CopyStore {
  mergeFile(versions: FileVersions): Promise<FileMerge>
}
