import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { Access, TenantId, WorkspaceId } from '@omne-harness/legal-identity'
import type {
  FileNewsListener,
  InstanceId,
  LineOfWork,
  WorkspaceCatalog,
  WorkspaceConventions,
  WorkspaceCopies,
  WorkspaceFileChanges as WorkspaceChangeRecord,
  WorkspaceFiles,
  WorkspaceGovernance,
  WorkspaceInstances,
} from '@omne-harness/workspace-contract'

/** The application decides whether this login acts for the tenant; the plugin cannot read a login. */
export interface WorkspacePrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

/** Taken at each call; absent while the workspace row is not there. */
export type WorkspaceFaces = Readonly<{
  governance: WorkspaceGovernance<unknown>
  instances: Pick<WorkspaceInstances<unknown>, 'associate' | 'claim' | 'dissociate' | 'verify'>
  catalog: WorkspaceCatalog<unknown>
  files: WorkspaceFiles<unknown>
  record: Pick<WorkspaceChangeRecord<unknown>, 'since'>
  conventions: WorkspaceConventions<unknown>
  /** Null: no copies are laid here. */
  copies: WorkspaceCopyFaces | null
}>

export type WorkspaceCopyFaces = Readonly<{ copies: WorkspaceCopies<unknown>; lines: CopyLines }>

/** A line of work as it is now: the session it goes on in, who dispatched it by which call, and how its last round stands. */
export type LineNow = Readonly<{
  session: string
  dispatchedBy: string | null
  callId: string | null
  isArchived: boolean
  round:
    | Readonly<{ kind: 'running' | 'over' | 'cancelled' }>
    | Readonly<{ kind: 'failed'; reason: string }>
}>

/** What whoever knows the sessions tells of them. A line that cannot be told is left out. */
export interface CopyLines {
  now(
    caller: Access<unknown>,
    lines: readonly LineOfWork[],
  ): Promise<ReadonlyMap<LineOfWork, LineNow>>
  /** Null: there is no such session of the tenant, or none that work can go on in. */
  lineOf(caller: Access<unknown>, session: string): Promise<LineOfWork | null>
  isIn(caller: Access<unknown>, session: string, copy: InstanceId): Promise<boolean | 'unavailable'>
}

/** Tells that a copy or a landing of the workspace may have changed, in whichever process; undefined while nothing here can. */
export type WorkspaceCopyChanges = (
  tenant: TenantId,
  workspace: WorkspaceId,
  listener: Readonly<{ changed(): void; closed(): void }>,
) => (() => void) | undefined

/** Tells that files of an instance may have changed, in whichever process that was; undefined while nothing here can. */
export interface WorkspaceFileChanges {
  subscribe(
    at: Readonly<{ tenant: TenantId; instance: InstanceId }>,
    listener: FileNewsListener,
  ): (() => void) | undefined
}
