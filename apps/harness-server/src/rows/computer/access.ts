import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type { ComputerPrincipals, KeepOutSource } from '@omne-harness/computer-access'
import { createComputerAccessPlugin } from '@omne-harness/computer-access/cordis'
import type { Answer, KeepOutView } from '@omne-harness/computer-contract'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { sessionInputSourcesKey } from '@omne-harness/session-cordis-contract/cordis'
import { COMPUTER_PRINCIPAL_KEY } from '../../entry/computer-principal.ts'
import { defineRow } from '../../row.ts'
import { COMPUTER_COMPONENT } from '../authorization/grants.ts'
import { installRowGrant } from '../authorization/row-grants.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { computerInputSource, offerTelling } from './agent-notices.ts'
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

const INJECTS = [accessRegistryKey, principalIssuerKey, COMPUTER_PRINCIPAL_KEY]
const plugin = createComputerAccessPlugin({ principals: principalsOf, source: sourceOf })

export const computerAccessRow = defineRow({
  row: 'computer-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: INJECTS,
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...plugin,
    inject: INJECTS,
    apply(ctx: Context, config: unknown) {
      installRowGrant(ctx, COMPUTER_COMPONENT)
      ctx.inject([sessionInputSourcesKey], child => {
        child[sessionInputSourcesKey].register(computerInputSource(COMPUTER_COMPONENT))
      })
      offerTelling(ctx, ctx.get(COMPUTER_PRINCIPAL_KEY) as unknown)
      return plugin.apply(ctx, config)
    },
  },
})
