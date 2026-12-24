import type { Context } from '@deepseek-ai/cordis'
import type { Principal } from '@omne-harness/access-cordis-contract'
import type { ScopePlaces, SessionScope, SessionScopes } from '@omne-harness/browser-access'
import { tenantEquals, type TenantId } from '@omne-harness/legal-identity'
import type { SessionListing } from '@omne-harness/session-access'
import type { SessionId } from '@omne-harness/session-contract'
import { sessionKey } from '@omne-harness/session-cordis-contract/cordis'
import type { SessionScopeOwnershipSource } from '../../entry/session-scope-source.ts'
import { sessionWorkReaderOf } from '../../entry/tool-requests.ts'
import { sessionListingOf } from '../session-access/index.ts'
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

export type TabScopesDeps = Readonly<{
  readWork: ReadWork
  owners: () => SessionScopeOwnershipSource | undefined
  place: () => SessionListing['place'] | undefined
}>

type Place =
  Extract<ScopePlaces, { kind: 'placed' }>['of'] extends ReadonlyMap<string, infer P> ? P : never

/** Which session opens tabs in which scope. New tabs of a session go to its latest scope; a session that never had one,
 * or whose last one ended, opens none. */
export function tabScopes({ readWork, owners, place }: TabScopesDeps): SessionScopes {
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
      const known = new Map<string, Promise<Place>>()
      /** A session sent out stands under the one that sent it, and under the conversation all of them came from. */
      const placeOf = async (opener: SessionId): Promise<Place> => {
        if (opener === session) return { session: opener }
        const at = await place()?.({ principal, tenant, session: opener })
        if (at === undefined || 'refused' in at) return 'unknown'
        const { parent, conversation } = at.ok
        const under = parent !== null && (parent === session || conversation === session)
        return under ? { session: opener } : 'elsewhere'
      }
      const ofScope = async (scope: string): Promise<Place> => {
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

export function tabScopesOf(ctx: Context): SessionScopes {
  const reader = ctx.intercept(sessionKey, { caller: 'reader' })
  return tabScopes({
    readWork: sessionWorkReaderOf(ctx) as never,
    owners: () => toolHitlHolder(ctx).scopeOwners(),
    place() {
      const directory = reader.get(sessionKey, false)?.directory
      return directory === undefined ? undefined : sessionListingOf(directory).place
    },
  })
}
