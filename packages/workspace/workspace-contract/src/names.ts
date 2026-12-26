import type { Access } from '@omne-harness/legal-identity'
import type { NameMatched } from '@omne-harness/text-search'
import type { FileAt, FilesAnswer, FileThing, RelativePath } from './files.ts'

export type NameMatch = Readonly<{
  path: RelativePath
  kind: FileThing['kind']
  matched: NameMatched
}>

export type NamesAsked = Readonly<{
  opening: string
  words: string
  /** Only what is below this directory, which is not told of itself. */
  below?: RelativePath
  after?: RelativePath
  limit: number
}>

export type NamesFound = Readonly<{
  /** In no order, and never what is ignored. */
  matches: Iterable<NameMatch>
  isAll: boolean
  /** These names are too many to hold: a walk over them stopped here. Null where they are held, or the walk is over. */
  next: RelativePath | null
  isWalked: boolean
  /** Which of these names any file or directory here has, but for those under `except`. Null: not all of them are known. */
  holding(names: ReadonlySet<string>, except?: readonly RelativePath[]): ReadonlySet<string> | null
}>

/** Finds files by their names in a directory of an instance, the attachment verified again at every call. Once `signal` is aborted it answers with what it has. */
export interface WorkspaceNames<P> {
  find(
    access: Access<P>,
    at: FileAt,
    asked: NamesAsked,
    signal: AbortSignal,
  ): Promise<FilesAnswer<NamesFound>>
  /** As `holding`, by what is held and was looked over a moment ago: nothing is read for it. */
  known(
    access: Access<P>,
    at: FileAt,
    names: ReadonlySet<string>,
    except?: readonly RelativePath[],
  ): Promise<FilesAnswer<ReadonlySet<string> | null>>
  readable(
    access: Access<P>,
    at: FileAt,
    paths: readonly RelativePath[],
  ): Promise<FilesAnswer<ReadonlySet<RelativePath>>>
}
