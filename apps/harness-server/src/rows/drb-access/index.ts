import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type { DrbFaces, DrbPrincipals } from '@omne-harness/drb-access'
import { createDrbAccessPlugin } from '@omne-harness/drb-access/cordis'
import { tenantIdSchema } from '@omne-harness/drb-contract'
import { drbChangesKey, drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'

/** The account of a tenant is the person it is: the person a record of DRB writes. */
export function personOf(tenant: string): string {
  const parsed = tenantCodec.parse(tenant)
  const account = parsed.ok ? accountCodec.encode(parsed.value.account) : undefined
  if (account === undefined || !account.ok) throw new TypeError('drb-access: no canonical tenant')
  return account.value
}

function principalsOf(ctx: Context): DrbPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
    callerOf: (principal, tenant) => ({
      asker: { tenant: tenantIdSchema.parse(tenant), principal },
      person: personOf(tenant),
    }),
  }
}

const plugin = createDrbAccessPlugin({
  principals: principalsOf,
  faces: ctx => ctx.get(drbKey) as DrbFaces | undefined,
  changes: ctx => ctx.get(drbChangesKey),
})

export const drbAccessRow = defineRow({
  row: 'drb-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: { ...plugin, inject: [accessRegistryKey, principalIssuerKey] },
})
