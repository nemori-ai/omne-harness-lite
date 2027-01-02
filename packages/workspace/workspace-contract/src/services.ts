import type { Access, TenantId, WorkspaceId } from '@omne-harness/legal-identity'
import type {
  Answer,
  ClaimedInstance,
  Enclosing,
  InstanceId,
  Located,
  NotPermitted,
  OperationId,
  OperationView,
  Read,
  RegisteredWorkspace,
  RulesReach,
  TypeName,
  Verification,
  WorkspaceSummary,
  WorkspaceView,
} from './values.ts'

/** Every operation names its subject and tenant. One with an effect also names itself. */
export interface WorkspaceGovernance<P> {
  /** The caller becomes the owner, the directory the first instance. Nothing in it is touched. */
  register(
    access: Access<P>,
    input: Readonly<{ operation: OperationId; address: string; type?: TypeName }>,
  ): Promise<Answer<RegisteredWorkspace>>

  grantParticipation(access: Access<P>, input: RelationInput): Promise<Answer<null>>
  grantAdmin(access: Access<P>, input: RelationInput): Promise<Answer<null>>
  revokeAdmin(access: Access<P>, input: RelationInput): Promise<Answer<null>>
  remove(access: Access<P>, input: RelationInput): Promise<Answer<null>>
  leave(access: Access<P>, input: Omit<RelationInput, 'target'>): Promise<Answer<null>>
  setRulesReach(
    access: Access<P>,
    input: Omit<RelationInput, 'target'> & Readonly<{ rules: RulesReach }>,
  ): Promise<Answer<null>>
  destroy(access: Access<P>, input: Omit<RelationInput, 'target'>): Promise<Answer<null>>

  operation(access: Access<P>, operation: OperationId): Promise<OperationView>
}

export type RelationInput = Readonly<{
  operation: OperationId
  workspace: WorkspaceId
  target: TenantId
}>

export interface WorkspaceInstances<P> {
  /** One more materialisation: only when the type admits it and someone asks. */
  associate(
    access: Access<P>,
    input: Readonly<{ operation: OperationId; workspace: WorkspaceId; address: string }>,
  ): Promise<Answer<Readonly<{ instance: InstanceId }>>>

  /** Ends an instance's association. The physical resource stays as it is. */
  dissociate(
    access: Access<P>,
    input: Readonly<{ operation: OperationId; workspace: WorkspaceId; instance: InstanceId }>,
  ): Promise<Answer<null>>

  /** No effect, no fact written. Who calls it and when is the caller's business. */
  verify(
    access: Access<P>,
    input: Readonly<{ workspace: WorkspaceId; instance: InstanceId }>,
  ): Promise<Verification>

  /** The instance registered at this address, compared as text. Nothing physical is looked at. `claim` makes it one when it is none, and answers the same one when asked again; without `register` it makes no workspace for it. When several workspaces could take it, `prefer` does if it is one of them. */
  locate(access: Access<P>, address: string): Promise<Located>

  /** The innermost of the instances this address is at or below, by the text of the two. Like `locate` it looks at nothing physical and writes nothing. */
  enclosing(access: Access<P>, address: string): Promise<Enclosing>

  claim(
    access: Access<P>,
    input: Readonly<{
      operation: OperationId
      address: string
      register: boolean
      prefer?: WorkspaceId
    }>,
  ): Promise<Answer<ClaimedInstance>>
}

export interface WorkspaceCatalog<P> {
  list(access: Access<P>): Promise<Read<readonly WorkspaceSummary[]>>
  describe(access: Access<P>, workspace: WorkspaceId): Promise<Read<WorkspaceView> | NotPermitted>
}
