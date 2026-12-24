import type { LineChanges } from '@omne-harness/line-changes'
import type { Access } from '@omne-harness/legal-identity'
import type { ContentVersion, RelativePath } from './files.ts'
import type { InstanceAt, NotReached } from './file-writes.ts'

/** One file of a change. Null stands for what whoever made it could not tell. */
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

/** A change that has been made. Told again by the same id, it is the same change. */
export type MadeChange = Readonly<{
  id: string
  by: ChangeAuthor
  files: readonly ChangedFile[]
  overwritten?: string
}>

export const CHANGE_BOUNDS = Object.freeze({ files: 1_000, idLength: 200, page: 30 })

export type ChangePosition = number

export type RecordedChange = Readonly<{
  id: string
  position: ChangePosition
  atMs: number
  /** Another tenant's is told neither by name nor by reference. */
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
      /** False when some after the position asked from are no longer kept, or never were recorded: what they changed is
       * to be compared. */
      isWhole: boolean
    }>
  | NotReached

export type ChangeFound =
  | Readonly<{ kind: 'found'; files: readonly ChangedFile[]; overwritten: string | null }>
  | Readonly<{ kind: 'not-recorded' }>
  | NotReached

export interface WorkspaceFileChanges<P> {
  /** For whoever made the change, once it is made. It asks for no permission: the files are changed already. */
  record(access: Access<P>, at: InstanceAt, change: MadeChange): Promise<ChangeRecorded>
  /** Files of it may have changed, and no record tells of it: from then on whoever reads on is told that it is not whole. */
  missed(access: Access<P>, at: InstanceAt): Promise<void>
  madeAs(access: Access<P>, at: InstanceAt, id: string): Promise<ChangeFound>
  /** Without `after` it tells of none, only where to ask from. */
  since(
    access: Access<P>,
    at: InstanceAt,
    after: ChangePosition | null,
    limit?: number,
  ): Promise<ChangesSince>
}
