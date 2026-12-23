import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type { ComputerPrincipals, KeepOutSource } from '@omne-harness/computer-access'
import { createComputerAccessPlugin } from '@omne-harness/computer-access/cordis'
import type { Answer, KeepOutView } from '@omne-harness/computer-contract'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { desktopHolderOf } from './holder.ts'

function principalsOf(ctx: Context): ComputerPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const text = tenantCodec.encode(tenant)
      if (!text.ok) return { refused: 'denied' }
      const issued = await actForMember(login, text.value)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

function sourceOf(ctx: Context): KeepOutSource | undefined {
  const holder = desktopHolderOf(ctx)
  return (
    holder && {
      async keepOut(tenant) {
        const reply = await holder.ask(tenant, { op: 'keep-out' })
        return reply.kind === 'answered' ? (reply.answer as Answer<KeepOutView>) : undefined
      },
    }
  )
}

export const computerAccessRow = defineRow({
  row: 'computer-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...createComputerAccessPlugin({ principals: principalsOf, source: sourceOf }),
    inject: [accessRegistryKey, principalIssuerKey],
  },
})
