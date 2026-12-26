import type { LineChange } from '@omne-harness/line-changes'
import type { ChangePosition, RecordedChange } from './file-changes.ts'
import type { ContentVersion, RelativePath } from './files.ts'
import type { NotReached } from './file-writes.ts'

// What others changed in files a reader touched and has not heard of, whether a record tells of it or not.
/** A file one reader touched, as it last knew it. `isTold`: by being told, and not from a look of its own. `onlyRecorded`: what no record tells of it is left for later. */
export type TouchedHere = Readonly<{
  path: RelativePath
  sinceMs: number
  knownMs: number
  version: ContentVersion | null
  stamp: FileStamp | null
  isGone: boolean
  isTold: boolean
  isCompared: boolean
  onlyRecorded?: boolean
}>

export type FileStamp = Readonly<{ sizeBytes: number; modifiedMs: number }>

export type UnheardAsked = Readonly<{
  reader: string
  /** Null where it has not heard of any in this instance yet. */
  after: ChangePosition | null
  files: readonly TouchedHere[]
  /** Of a file that may not be read neither what changed nor its name is told. */
  mayRead(path: RelativePath): Promise<boolean>
  signal: AbortSignal
}>

/** `returned`: it was gone, and is there again. `version`: of the whole file after this change. `lines` as the file is now. Null where they cannot be told. */
export type UnheardFile = Readonly<{
  path: RelativePath
  how: 'changed' | 'moved' | 'removed' | 'returned'
  from: RelativePath | null
  version: ContentVersion | null
  lines: readonly LineChange[] | null
}>

export type UnheardChange = Readonly<{
  id: string
  by: RecordedChange['by'] | Readonly<{ kind: 'unknown' }>
  files: readonly UnheardFile[]
  besides: Readonly<{ count: number; first: readonly RelativePath[] }>
}>

/** How a touched file was found, where that is not how the reader knew it. One that was moved is found at both places, here with the one before as `from`. */
export type FileFound = Readonly<{
  path: RelativePath
  from: RelativePath | null
  isGone: boolean
  version: ContentVersion | null
  stamp: FileStamp | null
  isCompared: boolean
}>

export type Unheard =
  | Readonly<{
      kind: 'read'
      position: ChangePosition
      changes: readonly UnheardChange[]
      found: readonly FileFound[]
    }>
  | NotReached
