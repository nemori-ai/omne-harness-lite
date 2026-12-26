import type { Principal } from '@omne-harness/access-cordis-contract'
import type { ActingForTenantPrincipal } from '@omne-harness/identity'
import type { PrincipalFacts } from '@omne-harness/session-access'

const LOGIN_WORK_OWNER = 'identity-login'

export const principalFacts: PrincipalFacts = {
  describe(principal: Principal) {
    const acting = principal as unknown as Partial<ActingForTenantPrincipal>
    if (acting.kind !== 'acting-for-tenant' || acting.work?.owner !== LOGIN_WORK_OWNER)
      return undefined
    if (acting.tenant === undefined) return undefined
    return { tenant: acting.tenant, account: acting.tenant.account.text, login: acting.work.work }
  },
}
