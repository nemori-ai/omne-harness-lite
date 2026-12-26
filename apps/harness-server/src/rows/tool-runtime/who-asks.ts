import type { PrincipalVerifier } from '@omne-harness/identity'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import { classify } from '../authorization/principals.ts'
import { sessionWorkOf } from './session-work.ts'

export type WhoAsks =
  | Readonly<{ kind: 'session'; session: string }>
  | Readonly<{ kind: 'system'; component: string }>
  | Readonly<{ kind: 'person' | 'nobody' | 'unavailable' }>

const NOBODY: WhoAsks = { kind: 'nobody' }

/** Who a subject is to a tenant once verified: the work of one of its sessions, a person of it come in by login, a component of the system, or nobody. */
export async function whoAsks(
  verifier: PrincipalVerifier | undefined,
  subject: unknown,
  tenant: TenantId,
): Promise<WhoAsks> {
  const checked = await Promise.resolve()
    .then(() => verifier?.verify(subject as never))
    .catch(() => undefined)
  if (checked === undefined || checked.kind === 'unavailable') return { kind: 'unavailable' }
  if (checked.kind !== 'verified') return NOBODY
  const work = sessionWorkOf(checked.principal, tenant)
  if (work !== undefined) return { kind: 'session', session: work.session }
  const who = classify(checked.principal)
  if (who?.column === 'system') return { kind: 'system', component: who.principal.component }
  const theirs = who?.column === 'login' && tenantEquals(who.principal.tenant, tenant)
  return theirs ? { kind: 'person' } : NOBODY
}
