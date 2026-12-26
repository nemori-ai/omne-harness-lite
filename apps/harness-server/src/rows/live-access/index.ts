import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { DEVICE_ABSENCE_MS, type LiveFaces, type LivePrincipals } from '@omne-harness/live-access'
import { createLiveAccessPlugin } from '@omne-harness/live-access/cordis'
import { liveLegsKey } from '@omne-harness/live-cordis-contract/cordis'
import { defineRow } from '../../row.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { principalFacts } from '../session-access/principal-facts.ts'

/** The login text Live compares is the one Session reads off the same principal (302b). */
function principalsOf(ctx: Context): LivePrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
    loginOf: principal => principalFacts.describe(principal)?.login,
  }
}

const plugin = createLiveAccessPlugin({
  principals: principalsOf,
  legs: ctx => ctx.get(liveLegsKey) as LiveFaces | undefined,
  absenceMs: DEVICE_ABSENCE_MS,
})

export const liveAccessRow = defineRow({
  row: 'live-access',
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
