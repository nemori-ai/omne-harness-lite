import type { AccessContribution, Principal } from '@omne-harness/access-cordis-contract'
import type { OutsideAccounts } from '@omne-harness/identity'
import type { IdentityProtocol } from '@omne-harness/identity-protocol'
import { actingOf, type Acting } from './caller.ts'

type Handlers = AccessContribution<IdentityProtocol>['operations']
type Names = 'begin-account-binding' | 'list-bound-accounts' | 'remove-account-binding'

const EMPTY = Object.freeze({})

/** What a person does with the accounts they hold elsewhere. Sending a code and asking whose an account is are not offered here. */
export function outsideAccounts(of: () => OutsideAccounts | undefined): Pick<Handlers, Names> {
  const held = async <A>(
    principal: Principal,
    work: (outside: OutsideAccounts, acting: Acting) => Promise<A>,
  ): Promise<A | Readonly<{ outcome: 'basis-unavailable' }>> => {
    const outside = of()
    return outside === undefined
      ? { outcome: 'basis-unavailable' }
      : work(outside, actingOf(principal))
  }
  return {
    'begin-account-binding': (call, { platform }) =>
      held(call.principal, async (outside, acting) => {
        const begun = await outside.begin({ ...acting, platform })
        return begun.kind === 'succeeded'
          ? { outcome: 'succeeded', body: { code: begun.code, expiresAt: begun.expiresAt } }
          : { outcome: begun.kind }
      }),
    'list-bound-accounts': call =>
      held(call.principal, async (outside, acting) => {
        const listed = await outside.list(acting)
        return listed.kind === 'succeeded'
          ? { outcome: 'succeeded', body: { accounts: [...listed.accounts] } }
          : { outcome: listed.kind }
      }),
    'remove-account-binding': (call, { platform }) =>
      held(call.principal, async (outside, acting) => {
        const removed = await outside.remove({ ...acting, platform })
        return removed.kind === 'succeeded' || removed.kind === 'no-change'
          ? { outcome: removed.kind, body: EMPTY }
          : { outcome: removed.kind }
      }),
  }
}
