import type { Access, WorkspaceId } from '@omne-harness/legal-identity'
import type { InstanceId, NotPermitted, Reason } from './values.ts'

declare const relativePathValue: unique symbol
/** A place below the root of an instance, its segments joined by `/`; the root itself is `.`. */
export type RelativePath = string & { readonly [relativePathValue]: true }

export const ROOT_PATH = '.' as RelativePath

const isSegment = (text: string): boolean =>
  text !== '' && text !== '.' && text !== '..' && !text.includes('\0')

export function relativePath(text: unknown): RelativePath | null {
  if (typeof text !== 'string') return null
  return text === ROOT_PATH || text.split('/').every(isSegment) ? (text as RelativePath) : null
}

export function pathSegments(path: RelativePath): readonly string[] {
  return path === ROOT_PATH ? [] : path.split('/')
}

export function pathBelow(directory: RelativePath, name: string): RelativePath {
  return (directory === ROOT_PATH ? name : `${directory}/${name}`) as RelativePath
}

export const FILE_PAGES = Object.freeze({ entries: 500, hits: 200, partBytes: 512 * 1024 })

export type FileThing =
  | Readonly<{ kind: 'file'; bytes: number; modifiedMs: number }>
  | Readonly<{ kind: 'directory'; modifiedMs: number }>
  | Readonly<{ kind: 'link' }>

export type FileLook = FileThing & Readonly<{ ignored: boolean }>
export type FileEntry = FileLook & Readonly<{ name: string }>

export type FilesSkipped = Readonly<{ why: string; count: number; first: readonly string[] }>

/** By the byte order of names, one of which `next` is. `.git` is not told of. */
export type FilesPage = Readonly<{
  entries: readonly FileEntry[]
  skipped: readonly FilesSkipped[]
  next: string | null
}>

/** The digest of the whole content, `sha256:<hex>`, whatever part of it was asked for. */
export type ContentVersion = `sha256:${string}`

export type FilePart = Readonly<{
  version: ContentVersion
  bytes: number
  from: number
  part: Uint8Array
}>

/** A name is part of a name, or a glob when it has a wildcard or a slash. An expression is RE2. */
export type FilesPattern =
  | Readonly<{ by: 'name'; name: string }>
  | Readonly<{ by: 'text'; text: string }>
  | Readonly<{ by: 'regex'; regex: string }>

export type FilesPosition = Readonly<{ path: RelativePath; line?: number }>

export type FilesFindAsked = Readonly<{
  pattern: FilesPattern
  ignoreCase?: boolean
  everything?: boolean
  after?: FilesPosition
  limit?: number
}>

export type FileHit = Readonly<{
  path: RelativePath
  kind: FileThing['kind']
  line: Readonly<{ number: number; excerpt: string }> | null
}>

export type FilesFound = Readonly<{
  hits: readonly FileHit[]
  skipped: readonly FilesSkipped[]
  end:
    | Readonly<{ kind: 'complete' }>
    | Readonly<{ kind: 'more'; after: FilesPosition; stopped: 'hits' | 'entries' | 'time' }>
}>

export type FileRefusal =
  | 'bad-path'
  | 'bad-request'
  | 'not-a-pattern'
  | 'pattern-too-large'
  | 'not-a-directory'
  | 'not-a-file'
  | 'is-link'
  | 'through-link'
  | 'shared'
  | 'other-volume'
  | 'no-access'
  | 'too-large'

export type ContentsAnswer<T> =
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'refused'; reason: FileRefusal }>
  | Readonly<{ kind: 'replaced' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type ContentsAt = Readonly<{ root: string; rootIdentity: string; path: RelativePath }>

export type FilesListAsked = Readonly<{ after?: string; limit?: number }>
export type FileRange = Readonly<{ from: number; bytes: number }>

/** Reads below a root it holds to its identity, and judges no permission. Given by whoever can reach the files. */
export interface WorkspaceContents {
  list(
    at: ContentsAt,
    asked: Readonly<{ after?: string; limit: number }>,
  ): Promise<ContentsAnswer<FilesPage>>
  look(at: ContentsAt): Promise<ContentsAnswer<FileLook>>
  read(at: ContentsAt, range: FileRange): Promise<ContentsAnswer<FilePart>>
  find(
    at: ContentsAt,
    asked: FilesFindAsked & Readonly<{ limit: number }>,
  ): Promise<ContentsAnswer<FilesFound>>
}

export type FilesAnswer<T> =
  | Exclude<ContentsAnswer<T>, { kind: 'replaced' }>
  | NotPermitted
  | Readonly<{ kind: 'instance-unavailable'; reason: Reason }>

export type FileAt = Readonly<{ workspace: WorkspaceId; instance: InstanceId; path: string }>

/** The files of an instance, the attachment verified again at every call. A text that is no path is refused. */
export interface WorkspaceFiles<P> {
  list(access: Access<P>, at: FileAt, asked?: FilesListAsked): Promise<FilesAnswer<FilesPage>>
  look(access: Access<P>, at: FileAt): Promise<FilesAnswer<FileLook>>
  read(access: Access<P>, at: FileAt, range?: Partial<FileRange>): Promise<FilesAnswer<FilePart>>
  find(access: Access<P>, at: FileAt, asked: FilesFindAsked): Promise<FilesAnswer<FilesFound>>
}
