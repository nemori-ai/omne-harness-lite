import type { AccessIdentity, LoginIdentity } from '@omne-harness/access-cordis-contract'
import type { ActsFor } from './pipeline.ts'

const acting = new WeakMap<object, string>()

/** Remembers the tenant a principal the entry was issued acts for: only the entry's own operations read it. */
export function issuedFor(principal: unknown, tenant: string): void {
  if (typeof principal === 'object' && principal !== null) acting.set(principal, tenant)
}

export const tenantActedFor = (principal: unknown): string | undefined =>
  typeof principal === 'object' && principal !== null ? acting.get(principal) : undefined

/** The login of a call may act for a tenant: its acting tenant was issued already, any other is asked of the identity. */
export function actingFor(identity: AccessIdentity, login: LoginIdentity, acting?: string) {
  return async (tenant: string): Promise<ActsFor> => {
    if (tenant === acting) return 'yes'
    try {
      const issued = await identity.actFor(login, tenant)
      return issued.outcome === 'issued' ? 'yes' : issued.outcome === 'denied' ? 'no' : 'unknown'
    } catch {
      return 'unknown'
    }
  }
}
