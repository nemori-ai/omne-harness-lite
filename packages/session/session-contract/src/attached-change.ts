import type { SessionId, SessionOperationId } from './identity.ts'
import { deriveSessionOperation } from './operations.ts'
import { standsAlready } from './session-place.ts'
import type { DeclarationChange, WorkSnapshot } from './values.ts'

type WorkspaceChange = Extract<DeclarationChange, { kind: 'workspace' }>

/** The operation that writes down what a session has attached once the DRB it stays in has changed; null when that is what it last said, or it is archived. The operation is the same until its workspaces change again, whoever asks for it. */
export function attachedChangeOperation(
  { tenant, session }: Readonly<{ tenant: string; session: SessionId }>,
  snapshot: Pick<WorkSnapshot, 'creation' | 'changes' | 'lifecycle' | 'revisions'>,
  change: WorkspaceChange,
): SessionOperationId | null {
  if (snapshot.lifecycle === 'archived' || standsAlready(snapshot, change)) return null
  return deriveSessionOperation({
    kind: 'selection-request',
    tenant,
    session,
    owner: '@omne-harness/session',
    request: `attached-changed/${snapshot.revisions.workspace}`,
  })
}
