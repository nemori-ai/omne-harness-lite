import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { Asker, DrbServices, TenantId } from '@omne-harness/drb-contract'

/** The application decides whether this login acts for the tenant; the plugin cannot read a login. */
export interface DrbPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
  /** Who asks DRB for this principal, and the reference of the person its record writes. */
  callerOf(principal: Principal, tenant: string): Readonly<{ asker: Asker; person: string }>
}

/** The session a create call makes, told before it is made: the same call names the same one. */
export interface NewSessions {
  identityOf(tenant: string, createCallId: string): string
}

/** The application services of DRB, taken at each call; absent while the DRB row is not there. */
export type DrbFaces = Pick<DrbServices, 'manage' | 'use' | 'attached' | 'operate' | 'close'>

/** Tells that the DRBs of a tenant may have changed, with no content. */
export interface DrbChangeFeed {
  subscribe(listener: (tenant: TenantId) => void): () => void
}
