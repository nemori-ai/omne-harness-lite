import type { Context } from '@deepseek-ai/cordis'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { SessionFailure, SessionId } from '@omne-harness/session-contract'
import { sessionWorkPrincipalsKey } from '@omne-harness/session-cordis-contract/cordis'
import type { TenantId } from '@omne-harness/legal-identity'

export type CoordinatorPrincipalFailure = Extract<
  SessionFailure,
  { kind: 'denied' | 'unavailable' | 'quarantined' }
>

export type CoordinatorPrincipalSource<P> = (
  input: Readonly<{ tenant: TenantId; session: SessionId }>,
) => Promise<Outcome<P, CoordinatorPrincipalFailure>>

const AWAY: CoordinatorPrincipalFailure = Object.freeze({
  kind: 'unavailable',
  owner: '@omne-harness/session-adapters',
  diagnostic: 'the principals of Session are not here now',
})

/** Asked at each call: a row that asks for work declares nothing for it, and is told when they are away. */
export function coordinatorPrincipalsOf(ctx: Context): CoordinatorPrincipalSource<unknown> {
  return async input =>
    ctx.get(sessionWorkPrincipalsKey, false)?.forSession({ actor: 'coordinator', ...input }) ??
    fail(AWAY)
}
