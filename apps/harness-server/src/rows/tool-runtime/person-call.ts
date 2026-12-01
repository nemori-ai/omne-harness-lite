import type { ActingForTenantPrincipal, PrincipalVerifier } from '@omne-harness/identity'
import type { ScopeBindingSource, ScopeRef } from '@omne-harness/runtime-context-contract'
import {
  accountCodec,
  tenantCodec,
  tenantEquals,
  type TenantId,
} from '@omne-harness/legal-identity'

export const PERSON_CALLS_COMPONENT = 'personCalls'
export const PERSON_CALLS_OWNER = 'harness.person-calls'
/** What a person's call that asks for a decision partway through is told: no card waits on a session for it. */
export const ASKS_A_PERSON =
  'this cannot be done now: it asks for a decision partway through, and a person cannot answer it from the panel. Nothing was done; hand it to a session that uses this DRB'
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

const PERSON_SCOPE = 'person-calls:'

/** The scope a person's call runs in: the tenant's own, bound to that tenant and nothing else. */
export function personScopeRefOf(tenant: TenantId): string | undefined {
  const text = tenantCodec.encode(tenant)
  return text.ok ? `${PERSON_SCOPE}${text.value}` : undefined
}

/** Sessions' scope bindings, and the scope of each tenant's persons bound to that tenant. */
export function withPersonScopes(
  sessions: ScopeBindingSource | undefined,
): ScopeBindingSource | undefined {
  if (sessions === undefined) return undefined
  return {
    async lookup(scope: ScopeRef) {
      if (!scope.ref.startsWith(PERSON_SCOPE) || scope.parent !== undefined)
        return sessions.lookup(scope)
      const tenant = tenantCodec.parse(scope.ref.slice(PERSON_SCOPE.length))
      return tenant.ok ? { kind: 'bound', tenant: tenant.value } : { kind: 'unbound' }
    },
  }
}
