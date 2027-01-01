import type { Context } from '@deepseek-ai/cordis'
import {
  identityClockKey,
  identityGovernanceKey,
  identityOperationsKey,
  outsideAccountsKey,
  principalStandingKey,
  tenantStandingKey,
  standingReservationsKey,
} from '@omne-harness/identity/cordis'
import { PrincipalStandingProvider } from '@omne-harness/identity-access/cordis'
import type { IdentitySqlConfig } from '@omne-harness/identity-sql'
import { IdentitySqlPlugin } from '@omne-harness/identity-sql/cordis'
import { storageKey } from '@omne-harness/sql-contract/cordis'
import { defineRow } from '../../row.ts'

export const identityRow = defineRow({
  row: 'identity',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [
      identityOperationsKey,
      tenantStandingKey,
      identityGovernanceKey,
      standingReservationsKey,
      principalStandingKey,
      outsideAccountsKey,
    ],
    injects: [storageKey, identityClockKey],
    sameProviderGroup: null,
  },
  contracts: { [principalStandingKey]: `${principalStandingKey}/1` },
  forExternalRows: [principalStandingKey],
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'identity',
    Config: IdentitySqlPlugin.Config,
    async apply(ctx: Context, config: IdentitySqlConfig) {
      await ctx.plugin(IdentitySqlPlugin, config)
      ctx.plugin(PrincipalStandingProvider)
    },
  },
})
