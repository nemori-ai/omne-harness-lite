import { defineAccessPlugin } from '@omne-harness/access-cordis-contract/cordis'
import {
  identityGovernanceKey,
  identityOperationsKey,
  outsideAccountsKey,
  PrincipalStandingService,
  principalVerifierKey,
  tenantStandingKey,
} from '@omne-harness/identity/cordis'
import type { PrincipalVerifier, TenantStandingSource } from '@omne-harness/identity'
import { identityProtocol } from '@omne-harness/identity-protocol'
import { createIdentityOperations } from './operations.ts'
import { principalStandingOf } from './principal-standing.ts'

export const identityAccessPlugin = defineAccessPlugin({
  name: 'identity-access',
  protocol: identityProtocol,
  handlers: provide => ({
    operations: createIdentityOperations({
      operations: () => provide(identityOperationsKey),
      governance: () => provide(identityGovernanceKey),
      outside: () => provide(outsideAccountsKey),
    }),
    observations: {},
  }),
})

/** The provider of `principalStanding`: it takes the verifier and the standing of this tree on every call. */
export class PrincipalStandingProvider extends PrincipalStandingService {
  readonly read: PrincipalStandingService['read'] = principalStandingOf({
    verifier: () => this.ctx.get(principalVerifierKey) as PrincipalVerifier | undefined,
    standing: () => this.ctx.get(tenantStandingKey) as TenantStandingSource | undefined,
  }).read
}
