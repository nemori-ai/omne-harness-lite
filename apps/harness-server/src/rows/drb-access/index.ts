import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type { DrbChangeFeed, DrbFaces, DrbPrincipals } from '@omne-harness/drb-access'
import { createDrbAccessPlugin } from '@omne-harness/drb-access/cordis'
import { tenantIdSchema } from '@omne-harness/drb-contract'
import { drbChangesKey, drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { accountCodec, tenantCodec } from '@omne-harness/legal-identity'
import { sessionIdentity } from '@omne-harness/session-access'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { bothEnded, elsewhereOf } from '../work-unit/elsewhere.ts'
import { HEEDED } from '../work-unit/heeded.ts'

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

/** The DRBs of a tenant, or what is attached to its sessions, may have changed: by a write of this process, or of another one. */
export function drbChangesOf(ctx: Context): DrbChangeFeed | undefined {
  const feed = ctx.get(drbChangesKey)
  if (feed === undefined) return undefined
  const elsewhere = elsewhereOf(ctx, { participants: HEEDED.DRBS })
  return {
    subscribe: listener =>
      bothEnded(
        bothEnded(
          feed.subscribe(listener),
          ctx.on('drb-cordis-contract/users-changed', (tenant, how) => {
            if (how === 'moved') listener(tenant)
          }),
        ),
        elsewhere(other => {
          const tenant = tenantIdSchema.safeParse(other)
          if (tenant.success) listener(tenant.data)
        }),
      ),
  }
}

const plugin = createDrbAccessPlugin({
  principals: principalsOf,
  sessions: { identityOf: sessionIdentity },
  faces: ctx => ctx.get(drbKey) as DrbFaces | undefined,
  changes: drbChangesOf,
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
