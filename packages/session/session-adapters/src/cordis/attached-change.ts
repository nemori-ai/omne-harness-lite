import {
  attachedChangeOperation,
  type SessionCommand,
  type SessionId,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import type { TenantId } from '@omne-harness/legal-identity'
import type { StepDirectory } from './working-directory-step.ts'

type Asked<P> = Readonly<{
  principal: P
  tenant: TenantId
  tenantText: string
  session: SessionId
  snapshot: WorkSnapshot
  drb: string
}>

/** What writes a change of the DRB the session stays in before the step that first works with it; null when the session said so already. */
export async function attachedChange<P>(
  directory: Pick<StepDirectory<P>, 'attachedNow'>,
  { principal, tenant, tenantText, session, snapshot, drb }: Asked<P>,
): Promise<Readonly<{ command: SessionCommand | null }> | Readonly<{ diagnostic: string }>> {
  const now = await directory.attachedNow?.({ principal, tenant, session, drb })
  if (now?.kind === 'unavailable') return now
  const change = now?.change ?? null
  if (change === null) return { command: null }
  const operation = attachedChangeOperation({ tenant: tenantText, session }, snapshot, change)
  if (operation === null) return { command: null }
  const { revision: expected } = snapshot
  return {
    command: {
      kind: 'change',
      input: { tenant, session, operation, expected, declaration: change },
    },
  }
}
