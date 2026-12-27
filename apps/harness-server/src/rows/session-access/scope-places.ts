import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { SessionListing } from '@omne-harness/session-access'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { sessionListingOf } from './index.ts'
import { toolHitlHolder } from '../tool-hitl/holder.ts'

type ReadWork = (
  access: Readonly<{ principal: unknown; tenant: TenantId; session: SessionId }>,
) => Promise<
  | Readonly<{
      ok: Readonly<{ contextScopes?: readonly Readonly<{ scope: string; ended: string | null }>[] }>
    }>
  | Readonly<{ failure: Readonly<{ kind: string }> }>
  | undefined
>

export type SessionScope =
  | Readonly<{ kind: 'scope'; scope: string }>
  | Readonly<{ kind: 'ended' | 'denied' | 'unavailable' }>
/** Which session a scope belongs to: the one asked about, or one it sent out with the title that has; `elsewhere` any other. */
export type ScopePlace =
  | Readonly<{ session: string; title?: string | null }>
  | 'elsewhere'
  | 'unknown'
export type ScopePlaces =
  | Readonly<{ kind: 'denied' | 'unavailable' }>
  | Readonly<{ kind: 'placed'; of: ReadonlyMap<string, ScopePlace> }>

export type SessionScopes = Readonly<{
  scopeOf(principal: Principal, tenant: TenantId, session: string): Promise<SessionScope>
  placesOf(
    principal: Principal,
    tenant: TenantId,
    session: string,
    scopes: readonly string[],
  ): Promise<ScopePlaces>
  openerOf(tenant: TenantId, scope: string): Promise<string | undefined>
}>

export type SessionScopesDeps = Readonly<{
  readWork: ReadWork
  owners: () => SessionScopeOwnershipSource | undefined
  place: () => SessionListing['place'] | undefined
}>

/** Which session has what a scope holds, such as a tab or a window. What is new goes to the latest scope of a session; one
 * that never had one, or whose last one ended, has none for it. */
export function sessionScopes({ readWork, owners, place }: SessionScopesDeps): SessionScopes {
  async function scopeOf(
    principal: Principal,
    tenant: TenantId,
    session: string,
  ): Promise<SessionScope> {
    const read = await readWork({ principal, tenant, session: session as SessionId })
    if (read === undefined) return { kind: 'unavailable' }
    if ('failure' in read)
      return { kind: read.failure.kind === 'denied' ? 'denied' : 'unavailable' }
    const binding = read.ok.contextScopes?.at(-1)
    if (binding === undefined || binding.ended !== null) return { kind: 'ended' }
    return { kind: 'scope', scope: binding.scope }
  }
  /** The owner of a scope, when it is a session of the tenant. */
  async function openerOf(tenant: TenantId, scope: string): Promise<SessionId | undefined> {
    const owner = await owners()?.lookup({ ref: scope } as never)
    if (owner?.kind !== 'bound' || !tenantEquals(owner.tenant, tenant)) return undefined
    return owner.session
  }
  return {
    scopeOf,
    openerOf,
    async placesOf(principal, tenant, session, scopes) {
      const own = await scopeOf(principal, tenant, session)
      if (own.kind === 'denied' || own.kind === 'unavailable') return { kind: own.kind }
      const known = new Map<string, Promise<ScopePlace>>()
      /** A session sent out stands under the one that sent it, and under the conversation all of them came from. */
      const placeOf = async (opener: SessionId): Promise<ScopePlace> => {
        if (opener === session) return { session: opener }
        const at = await place()?.({ principal, tenant, session: opener })
        if (at === undefined || 'refused' in at) return 'unknown'
        const { parent, conversation, title } = at.ok
        const under = parent !== null && (parent === session || conversation === session)
        return under ? { session: opener, title } : 'elsewhere'
      }
      const ofScope = async (scope: string): Promise<ScopePlace> => {
        const opener = await openerOf(tenant, scope)
        if (opener === undefined) return 'unknown'
        const found = known.get(opener) ?? placeOf(opener)
        known.set(opener, found)
        return found
      }
      const placed = await Promise.all(
        scopes.map(
          async scope => [scope, await ofScope(scope).catch(() => 'unknown' as const)] as const,
        ),
      )
      return { kind: 'placed', of: new Map(placed) }
    },
  }
}

export function sessionScopesOf(ctx: Context): SessionScopes {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  return sessionScopes({
    readWork: sessionWorkReaderOf(ctx) as never,
    owners: () => toolHitlHolder(ctx).scopeOwners(),
    place() {
      const directory = reader.get(sessionKey, false)?.directory
      return directory === undefined ? undefined : sessionListingOf(directory).place
    },
  })
}
