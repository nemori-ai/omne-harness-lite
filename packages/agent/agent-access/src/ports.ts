import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type { AgentDefinitionBody } from '@omne-harness/agent-protocol'
import type { TenantId } from '@omne-harness/legal-identity'

/** The application decides whether this login acts for the tenant; the plugin cannot read a login. */
export interface AgentPrincipals {
  actingFor(
    login: LoginIdentity,
    tenant: string,
  ): Promise<{ readonly ok: Principal } | { readonly refused: 'denied' | 'basis-unavailable' }>
}

export type AgentDefinitionRead =
  | Readonly<{ kind: 'found'; definition: AgentDefinitionBody }>
  | Readonly<{ kind: 'absent' | 'unavailable' }>

/** Taken at each call; asked only for a tenant the login was let act for. */
export interface AgentDefinitions {
  named(tenant: TenantId, name: string): Promise<AgentDefinitionRead>
}
