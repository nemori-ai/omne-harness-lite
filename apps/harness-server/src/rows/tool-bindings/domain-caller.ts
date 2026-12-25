import type { PrincipalVerifier } from '@omne-harness/identity'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import { accountCodec, tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId, WorkPort } from '@omne-harness/session-contract'
import { verifySessionWork } from '../tool-runtime/session-work.ts'

/** Who a domain tool call acts for: the call's tenant and account own it, the session's agent acts. */
export type DomainCaller = Readonly<{
  tenantId: string
  ownerId: string
  principalRef: string
  actorRef: string
  session: string
}>

function callerIn(principal: ActingForTenantPrincipal, session: string): DomainCaller | undefined {
  const { tenant, work } = principal
  const tenantText = tenantCodec.encode(tenant)
  const account = accountCodec.encode(tenant.account)
  if (!tenantText.ok || !account.ok) return undefined
  const ref = standingPrincipalRef({ ...principal, work: { ...work, work: session } })
  return {
    tenantId: tenantText.value,
    ownerId: account.value,
    principalRef: ref,
    actorRef: ref,
    session,
  }
}

/** The caller of a session agent's tool call; undefined unless the principal is that session's
 * verified work principal of the call's tenant. Nothing is taken from the model. */
export async function domainCallerOf(
  verifier: PrincipalVerifier | undefined,
  principal: unknown,
  tenant: TenantId,
): Promise<DomainCaller | undefined> {
  const work = await verifySessionWork(verifier, principal, tenant)
  return work.kind === 'session' ? callerIn(work.principal, work.session) : undefined
}

/** The same caller named by the work of its session: one agent, whichever session goes on with that work.
 * Undefined also while that work cannot be read. */
export async function workCallerOf(
  verifier: PrincipalVerifier | undefined,
  lines: Pick<WorkPort, 'lineOf'>,
  principal: unknown,
  tenant: TenantId,
): Promise<DomainCaller | undefined> {
  const work = await verifySessionWork(verifier, principal, tenant)
  if (work.kind !== 'session') return undefined
  const at = await lines
    .lineOf({ tenant, session: work.session as SessionId })
    .catch(() => ({ kind: 'unavailable' }) as const)
  return at.kind === 'line' ? callerIn(work.principal, at.line) : undefined
}
