import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { Answer, KeepOutView } from '@omne-harness/computer-contract'
import type { TenantId } from '@omne-harness/legal-identity'

/** The application decides whether this login acts for the tenant; the plugin cannot read a login. */
export interface ComputerPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: TenantId,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

/** Whoever holds the desktop of this machine, asked at each call; undefined: it did not answer. */
export interface KeepOutSource {
  keepOut(tenant: TenantId): Promise<Answer<KeepOutView> | undefined>
}
