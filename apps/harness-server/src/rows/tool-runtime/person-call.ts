import type { ActingForTenantPrincipal, PrincipalVerifier } from '@omne-harness/identity'
import {
  accountCodec,
  tenantCodec,
  tenantEquals,
  type TenantId,
} from '@omne-harness/legal-identity'

export const PERSON_CALLS_COMPONENT = 'personCalls'
export const PERSON_CALLS_OWNER = 'harness.person-calls'
export const PERSON_CALL_CONSUMER = Object.freeze({
  owner: '@omne-harness/harness-server#person-calls',
  purpose: 'person-call',
})

/** The account a tenant is: the only person a call of that tenant is made for. */
export function accountTextOf(tenant: TenantId): string | undefined {
  if (!tenantCodec.encode(tenant).ok) return undefined
  const account = accountCodec.encode(tenant.account)
  return account.ok ? account.value : undefined
}

function recordOf(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

/** A call a person makes, acted for the tenant of that person's own account; anything else is none. */
export function personCallOf(
  principal: unknown,
  tenant?: TenantId,
): Readonly<{ principal: ActingForTenantPrincipal; account: string }> | undefined {
  const p = recordOf(principal)
  const actor = recordOf(p?.['actor'])
  const work = recordOf(p?.['work'])
  if (
    p?.['kind'] !== 'acting-for-tenant' ||
    actor?.['kind'] !== 'system' ||
    actor['component'] !== PERSON_CALLS_COMPONENT ||
    work?.['owner'] !== PERSON_CALLS_OWNER
  )
    return undefined
  const acting = principal as ActingForTenantPrincipal
  const account = accountTextOf(acting.tenant)
  if (account === undefined || work['work'] !== account) return undefined
  if (
    tenant !== undefined &&
    (!tenantCodec.encode(tenant).ok || !tenantEquals(acting.tenant, tenant))
  )
    return undefined
  return { principal: acting, account }
}

export type VerifiedPersonCall =
  | Readonly<{ kind: 'person'; principal: ActingForTenantPrincipal; account: string }>
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>

export async function verifyPersonCall(
  verifier: PrincipalVerifier | undefined,
  principal: unknown,
  tenant?: TenantId,
): Promise<VerifiedPersonCall> {
  if (verifier === undefined)
    return { kind: 'unavailable', diagnostic: 'principal verifier absent' }
  let checked: Awaited<ReturnType<PrincipalVerifier['verify']>>
  try {
    checked = await verifier.verify(principal)
  } catch {
    return { kind: 'unavailable', diagnostic: 'principal verification threw' }
  }
  if (checked.kind === 'unavailable')
    return { kind: 'unavailable', diagnostic: 'principal verifier unavailable' }
  if (checked.kind !== 'verified') return { kind: 'denied' }
  const call = personCallOf(checked.principal, tenant)
  return call === undefined ? { kind: 'denied' } : { kind: 'person', ...call }
}
