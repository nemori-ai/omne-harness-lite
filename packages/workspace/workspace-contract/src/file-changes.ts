import type { LineChange, LineChanges } from '@omne-harness/line-changes'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import type { ContentVersion, RelativePath } from './files.ts'
import type { InstanceAt, NotReached, PutAside } from './file-writes.ts'

export type ChangedFile =
  | Readonly<{
      kind: 'written'
      path: RelativePath
      before: ContentVersion | 'absent' | null
      after: ContentVersion | null
      lines: LineChanges | null
    }>
  | Readonly<{ kind: 'moved'; from: RelativePath; path: RelativePath }>
  | Readonly<{ kind: 'removed'; path: RelativePath; before: ContentVersion | null }>

export type ChangeAuthor = Readonly<{ reference: string; name: string }>

/** The one person a tenant is; any other author is an agent. */
export const PERSON: ChangeAuthor = Object.freeze({ reference: 'person', name: 'person' })

export const authorKind = ({ reference }: ChangeAuthor): 'person' | 'agent' =>
  reference === PERSON.reference ? 'person' : 'agent'

/** A change that has been made. Told again by the same id, it is the same change. */
export type MadeChange = Readonly<{
  id: string
  atMs: number
  by: ChangeAuthor
  files: readonly ChangedFile[]
  aside?: PutAside
}>

export const CHANGE_BOUNDS = Object.freeze({ files: 1_000, idLength: 200, page: 30 })

export type ChangePosition = number

export type RecordedChange = Readonly<{
  id: string
  position: ChangePosition
  atMs: number
  by: Readonly<{ kind: 'named' } & ChangeAuthor> | Readonly<{ kind: 'another-participant' }>
  files: readonly ChangedFile[]
}>

export type ChangeRecorded =
  | Readonly<{ kind: 'recorded'; position: ChangePosition }>
  | Readonly<{ kind: 'refused'; reason: 'bad-request' | 'no-instance' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export type ChangesSince =
  | Readonly<{
      kind: 'read'
      changes: readonly RecordedChange[]
      position: ChangePosition
      isAll: boolean
      /** False when some after the position asked from are not kept: what they changed is to be compared. */
      isWhole: boolean
    }>
  | NotReached

export type ChangeFound =
  | (Readonly<{ kind: 'found'; files: readonly ChangedFile[] }> & PutAside)
  | Readonly<{ kind: 'not-recorded' }>
  | NotReached

/** A file one reader touched, as it last knew it. */
export type TouchedHere = Readonly<{
  path: RelativePath
  sinceMs: number
  knownMs: number
  version: ContentVersion | null
  stamp: FileStamp | null
  isGone: boolean
  /** It was found so by looking at the file, with no record of who did it. */
  isCompared: boolean
}>

export type FileStamp = Readonly<{ sizeBytes: number; modifiedMs: number }>

export type UnheardAsked = Readonly<{
  /** The author whose own changes it need not hear of. */
  reader: string
  /** Null where it has not heard of any in this instance yet. */
  after: ChangePosition | null
  files: readonly TouchedHere[]
  /** Of a file that may not be read neither what changed nor its name is told. */
  mayRead(path: RelativePath): Promise<boolean>
  signal: AbortSignal
}>

export type UnheardFile = Readonly<{
  path: RelativePath
  how: 'changed' | 'moved' | 'removed'
  from: RelativePath | null
  /** As the file is now; null where that cannot be told. */
  lines: readonly LineChange[] | null
}>

export type UnheardChange = Readonly<{
  id: string
  by: RecordedChange['by'] | Readonly<{ kind: 'unknown' }>
  files: readonly UnheardFile[]
  /** Files of the same change that the reader never touched. */
  besides: Readonly<{ count: number; first: readonly RelativePath[] }>
}>

/** How a touched file was found, where that is not how the reader knew it. */
export type FileFound = Readonly<{
  path: RelativePath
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

export interface WorkspaceFileChanges<P> {
  /** For whoever made the change, once it is made. It asks for no permission. One that is not recorded is told again, or `missed`. */
  record(tenant: TenantId, at: InstanceAt, change: MadeChange): Promise<ChangeRecorded>
  /** Files of it may have changed, and no record will tell of it: whoever reads on is told that it is not whole. Answers whether that is noted; when it is not, this process tries on, unless it is told again. */
  missed(tenant: TenantId, at: InstanceAt, otherwise: 'try-on' | 'told-again'): Promise<boolean>
  madeAs(access: Access<P>, at: InstanceAt, id: string): Promise<ChangeFound>
  /** Without `after` it tells of none, only where to ask from. */
  since(
    access: Access<P>,
    at: InstanceAt,
    after: ChangePosition | null,
    limit?: number,
  ): Promise<ChangesSince>
  /** What others changed in the files a reader touched and has not heard of, whether a record tells of it or not. */
  unheard(access: Access<P>, at: InstanceAt, asked: UnheardAsked): Promise<Unheard>
}
