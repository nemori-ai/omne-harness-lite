import type { LoginIdentity, Principal } from '@omne-harness/access-cordis-contract'
import type {
  AgentDefinitionBody,
  AgentDefinitionListingBody,
  SessionLoopBody,
  SessionLoopFrame,
} from '@omne-harness/agent-protocol'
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

/** The definitions a tenant sees now, each with its name, type and summary, and the ones it holds and
 * cannot use, each with why; unavailable while that cannot be known. */
export type AgentDefinitionsListed =
  | Readonly<{
      kind: 'listed'
      definitions: readonly AgentDefinitionListingBody[]
      unusable?: readonly Readonly<{
        name: string
        reason: string
        type?: AgentDefinitionListingBody['type']
      }>[]
    }>
  | Readonly<{ kind: 'unavailable' }>

/** Taken at each call; asked only for a tenant the login was let act for. */
export interface AgentDefinitions {
  named(tenant: TenantId, name: string): Promise<AgentDefinitionRead>
  visible(tenant: TenantId): Promise<AgentDefinitionsListed>
}

export type SessionLoopAt = Readonly<{ principal: Principal; tenant: TenantId; session: string }>

/** Absent is a session the tenant has none of: one of another tenant reads the same. */
export type SessionLoopRead =
  | Readonly<{ kind: 'read'; loop: SessionLoopBody }>
  | Readonly<{ kind: 'absent' | 'unavailable' }>

export type LoopStandingFrame = Extract<SessionLoopFrame, { kind: 'standing' }>
export type SessionLoopListener = Readonly<{
  changed(): void
  stands(frame: LoopStandingFrame): void
  closed(): void
}>

/** The loop of one session: its graph and where its execution stands. Taken at each call; asked only as a principal the login was let act as. */
export interface SessionLoops {
  read(at: SessionLoopAt): Promise<SessionLoopRead>
  watch(
    at: SessionLoopAt,
    listener: SessionLoopListener,
  ): Promise<(() => void) | 'absent' | 'unavailable'>
}
