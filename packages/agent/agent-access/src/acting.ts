import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { AgentPrincipals } from './ports.ts'

const DENIED = Object.freeze({ outcome: 'denied' as const })
const UNAVAILABLE = Object.freeze({ outcome: 'basis-unavailable' as const })

export type Acting = (
  login: LoginIdentity,
  tenant: TenantId,
) => Promise<Readonly<{ principal: Principal }> | typeof DENIED | typeof UNAVAILABLE>

/** The first two steps of every handler: whether the login may act for the tenant, and the principal it then acts as. */
export function actingOf(principals: AgentPrincipals): Acting {
  return async (login, tenant) => {
    const text = tenantCodec.encode(tenant)
    if (!text.ok) throw new TypeError('agent-access: tenant is not a minted TenantId')
    try {
      const issued = await principals.actingFor(login, text.value)
      if ('ok' in issued) return { principal: issued.ok }
      return issued.refused === 'denied' ? DENIED : UNAVAILABLE
    } catch {
      return UNAVAILABLE
    }
  }
}
