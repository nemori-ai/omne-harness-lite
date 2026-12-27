import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type {
  FileNewsListener,
  InstanceId,
  WorkspaceCatalog,
  WorkspaceConventions,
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
}>

/** Tells that files of an instance may have changed, in whichever process that was; undefined while nothing here can. */
export interface WorkspaceFileChanges {
  subscribe(
    at: Readonly<{ tenant: TenantId; instance: InstanceId }>,
    listener: FileNewsListener,
  ): (() => void) | undefined
}
