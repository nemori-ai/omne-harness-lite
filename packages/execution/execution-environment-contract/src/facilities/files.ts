import {
  describeFacility,
  type FacilityDescriptor,
  type FacilityRequest,
  type FacilityResult,
} from '../facility.ts'

export type ObjectToken = { readonly token: string }
export type HandleGeneration = { readonly object: ObjectToken; readonly generation: string }
export type FileVersion = string

export type FileRequest<P> = FacilityRequest<P> & {
  readonly observeDirectory?: true
  readonly path: string
  readonly named: ObjectToken | null
}

export type FileIdentity = {
  readonly object: ObjectToken
  readonly handle: HandleGeneration
  readonly version: FileVersion
}

export type FileDigest = `sha256:${string}`

export type FileContent = { readonly digest: FileDigest; readonly executable: boolean }

export type ExpectedContent = Pick<FileContent, 'digest'> & Partial<Pick<FileContent, 'executable'>>

export type FileContentConflict = {
  readonly kind: 'rejected'
  readonly requestId: string
  readonly reason: 'conflict'
  readonly present: FileContent | null
  readonly kept?: FileKeptRef
}

export type FileKeptRef = { readonly id: string }

export type FileSetAside = {
  readonly kept?: FileKeptRef
  readonly leftover?: FileKeptRef
}

/** What of the room for other versions of files stands in the way, and what would not. */
export type FileSetAsideRoom =
  | { readonly full: 'setAside'; readonly freesAtMs: number }
  | { readonly full: 'tooLargeToSetAside'; readonly mostBytes: number }

export type FileSetAsideFull = {
  readonly kind: 'rejected'
  readonly requestId: string
  readonly reason: 'capacity'
} & FileSetAsideRoom

export type FileUnsettled = {
  readonly kind: 'unknown'
  readonly requestId: string
} & FileSetAside

export type KeptFile = {
  readonly path: string
  readonly keptAtMs: number
  readonly digest: FileDigest
  readonly sizeBytes: number
}

export type ContentCheckedChanges =
  | { readonly kind: 'offered'; readonly by: 'exchange' | 'link' }
  | {
      readonly kind: 'absent'
      readonly why: 'fileSystem' | 'nowhereToKeep' | 'platform'
    }

export type FileWriteResult = FileIdentity & {
  readonly writeEffect?: 'created' | 'in-place' | 'replaced'
} & FileSetAside

export type FileInformation = FileIdentity & {
  readonly type: 'file' | 'directory' | 'symlink'
  readonly sizeBytes: number
  readonly modifiedMs: number
}

export type FileEntry = FileInformation & {
  /** One actual entry name relative to the listed directory, never an object-token projection. */
  readonly name?: string
}

export type FileTarget = { readonly path: string; readonly named: ObjectToken | null }

export type FileBatchCondition =
  | { readonly expectedVersion: FileVersion | null }
  | { readonly expected: ExpectedContent }

export type FileBatchEntry = FileTarget & { readonly bytes: Uint8Array } & FileBatchCondition

export type FileBatchRef = { readonly id: string; readonly generation: string }

export type FileSetAsideAt = { readonly path: string; readonly kept: FileKeptRef }

export type FileBatchOutcome = {
  readonly batch: FileBatchRef
  readonly published: readonly string[]
  readonly kept?: readonly FileSetAsideAt[]
  readonly leftover?: readonly FileSetAsideAt[]
} & (
  | { readonly kind: 'committed' }
  | {
      readonly kind: 'unknown'
      readonly reason: 'effectUnknown' | 'conflict' | 'closed' | 'unavailable'
    }
)

export type FileBatchRecognition = {
  readonly batch: FileBatchRef
  readonly state: 'complete' | 'partial' | 'interrupted' | 'conflict' | 'pending'
  readonly published: readonly string[]
  readonly matchingPrepared: readonly string[]
  readonly conflicting: readonly string[]
}

/** Why one entry or line was left out, or one directory not entered, of a list or a search that went on without it. */
export type FileSkipReason =
  | 'binary'
  | 'excluded'
  | 'ignored'
  | 'link'
  | 'longLine'
  | 'nameNotUtf8'
  | 'otherVolume'
  | 'outsideScope'
  | 'rulesUnread'
  | 'shared'
  | 'tooLarge'
  | 'unreadable'

export type FileSkips = {
  readonly why: FileSkipReason
  readonly count: number
  readonly first: readonly string[]
}

/** With a slash, a glob or a part is about the path below the start. In a part a star is any text, the rest as written. */
export type FileSearchPattern =
  | { readonly by: 'name'; readonly glob: string }
  | { readonly by: 'part'; readonly part: string }
  | { readonly by: 'text'; readonly text: string }
  | { readonly by: 'regex'; readonly regex: string }

export function nameGlob(partOrGlob: string): string {
  return /[*?[{/]/u.test(partOrGlob) ? partOrGlob : `*${partOrGlob.replaceAll('\\', '\\\\')}*`
}

/** The last entry looked at, by its path below the start, and the last line in a file not read to its end. */
export type FileSearchPosition = { readonly path: string; readonly line?: number }

export type FileSearchRequest<P> = FileRequest<P> & {
  readonly pattern: FileSearchPattern
  readonly ignoreCase?: boolean
  readonly recursive: boolean
  readonly excludeDirectories?: readonly string[]
  readonly ignoreFiles?: readonly string[]
  /** What such files say in the directories above the start, the highest first; `start` is the start below each. */
  readonly ignoreAbove?: readonly { readonly start: string; readonly text: string }[]
  readonly after?: FileSearchPosition
  readonly limit?: number
}

export type FileSearchHit = {
  readonly path: string
  readonly object: ObjectToken
  readonly type: FileInformation['type']
  readonly line?: { readonly number: number; readonly excerpt: string }
}

export type FileSearchEnd =
  | { readonly kind: 'complete' }
  | {
      readonly kind: 'more'
      readonly after: FileSearchPosition
      readonly stopped: 'hits' | 'entries' | 'time'
    }

export type FileSearchRejection = {
  readonly kind: 'rejected'
  readonly requestId: string
  readonly reason: 'invalidInput'
  readonly pattern: 'invalid' | 'tooLarge'
}

export interface FileSystemFacility<P> {
  read(
    request: FileRequest<P> & { readonly offsetBytes?: number; readonly limitBytes?: number },
  ): Promise<
    FacilityResult<
      FileIdentity & {
        readonly bytes: Uint8Array
        readonly nextOffsetBytes: number
        readonly eof: boolean
      }
    >
  >
  stat(
    request: FileRequest<P> & { readonly contentChecked?: true },
  ): Promise<FacilityResult<FileInformation & { readonly contentChecked?: ContentCheckedChanges }>>
  write(
    request: FileRequest<P> & {
      readonly bytes: Uint8Array
      readonly mode: 'create' | 'replace'
      readonly expectedVersion?: FileVersion
      readonly expected?: ExpectedContent | 'absent'
      readonly executable?: boolean
    },
  ): Promise<
    FacilityResult<FileWriteResult> | FileContentConflict | FileSetAsideFull | FileUnsettled
  >
  close(
    request: FileRequest<P> & { readonly handle: HandleGeneration },
  ): Promise<FacilityResult<{ readonly handle: HandleGeneration }>>

  list(request: FileRequest<P> & { readonly after?: string; readonly limit?: number }): Promise<
    FacilityResult<{
      readonly directory: FileIdentity
      readonly entries: readonly FileEntry[]
      readonly skipped: readonly FileSkips[]
      readonly next?: string
    }>
  >
  search(request: FileSearchRequest<P>): Promise<
    | FacilityResult<{
        readonly root: FileIdentity
        readonly hits: readonly FileSearchHit[]
        readonly skipped: readonly FileSkips[]
        readonly end: FileSearchEnd
      }>
    | FileSearchRejection
  >
  mkdir(
    request: FileRequest<P> & { readonly parents: boolean },
  ): Promise<FacilityResult<FileIdentity>>
  remove(
    request: FileRequest<P> & {
      readonly recursive: boolean
      readonly expectedVersion?: FileVersion
      readonly expected?: ExpectedContent
    },
  ): Promise<
    | FacilityResult<{ readonly removed: ObjectToken } & FileSetAside>
    | FileContentConflict
    | FileSetAsideFull
    | FileUnsettled
  >
  listKept(
    request: FacilityRequest<P> & { readonly path: string; readonly sinceMs: number },
  ): Promise<FacilityResult<{ readonly kept: readonly (FileKeptRef & KeptFile)[] }>>
  readKept(
    request: FacilityRequest<P> & {
      readonly kept: FileKeptRef
      readonly offsetBytes?: number
      readonly limitBytes?: number
    },
  ): Promise<
    FacilityResult<
      KeptFile & {
        readonly bytes: Uint8Array
        readonly nextOffsetBytes: number
        readonly eof: boolean
      }
    >
  >
  move(
    request: FileRequest<P> & {
      readonly target: FileTarget
      readonly replace: boolean
      readonly expectedVersion?: FileVersion
    },
  ): Promise<FacilityResult<{ readonly source: ObjectToken; readonly target: FileIdentity }>>
  copy(
    request: FileRequest<P> & {
      readonly target: FileTarget
      readonly replace: boolean
      readonly expectedVersion?: FileVersion
    },
  ): Promise<
    | FacilityResult<{ readonly source: ObjectToken; readonly target: FileIdentity }>
    | FileSetAsideFull
  >

  commitBatch(
    request: FacilityRequest<P> & {
      readonly observeDirectory?: true
      readonly entries: readonly FileBatchEntry[]
    },
  ): Promise<FacilityResult<FileBatchOutcome> | FileSetAsideFull>
  recoverBatch(
    request: FacilityRequest<P> & { readonly batch: FileBatchRef },
  ): Promise<FacilityResult<FileBatchRecognition>>
}

declare module '../facility.ts' {
  interface EnvironmentFacilities {
    files: FileSystemFacility<unknown>
  }
}

export const filesFacility: FacilityDescriptor<'files'> = describeFacility('files', {
  read: 'guarded',
  stat: 'guarded',
  write: 'guarded',
  close: 'guarded',
  list: 'guarded',
  search: 'guarded',
  mkdir: 'guarded',
  remove: 'guarded',
  listKept: 'guarded',
  readKept: 'guarded',
  move: 'guarded',
  copy: 'guarded',
  commitBatch: 'guarded',
  recoverBatch: 'guarded',
})
