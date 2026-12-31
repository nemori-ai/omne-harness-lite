import type { IdentityProtocol } from '@omne-harness/identity-protocol'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { callerOf } from './caller.ts'
import type { Governed } from './preferences.ts'

type Handlers = AccessContribution<IdentityProtocol>['operations']

const EMPTY = Object.freeze({})

export function ownLogins(governed: Governed): Pick<Handlers, 'delegate-login' | 'revoke-login'> {
  return {
    'delegate-login': (call, body) =>
      governed(async governance => {
        const outcome = await governance.delegateLogin({
          login: callerOf(call.principal).login,
          delegate: body.delegate,
        })
        if (outcome.kind !== 'succeeded') return { outcome: outcome.kind }
        return {
          outcome: 'succeeded',
          body: {
            loginId: outcome.login,
            tenantId: outcome.tenant,
            issuedAt: outcome.issuedAt,
            loginProof: outcome.loginProof,
          },
        }
      }),

    'revoke-login': (call, body) =>
      governed(async governance => {
        const outcome = await governance.revokeLogin({
          login: callerOf(call.principal).login,
          target: body.targetLoginId,
        })
        switch (outcome.kind) {
          case 'succeeded':
          case 'no-change':
          case 'not-visible':
            return { outcome: outcome.kind, body: EMPTY }
          default:
            return { outcome: outcome.kind }
        }
      }),
  }
}
