import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  handoffsLiftedBy,
  handoffsLiftedKey,
  sessionHandoffSettings,
  sessionHandoffSettingsPlugin,
  SessionHandoffsLifted,
  type HandoffsLifted,
} from '@omne-harness/session-adapters/cordis'
import { defineRow } from '../../row.ts'
import {
  tenantIndependentSettingsKey,
  type TenantIndependentSettingsService,
} from '../governance/independent-settings-service.ts'

/** What the tenant set, and inside it what the work thread has of its own. Where the tenant's cannot be read, nothing is lifted: a lock could be there. */
export function handoffsLiftedReader(
  settings: () => Pick<TenantIndependentSettingsService, 'layersOf'> | undefined,
): HandoffsLifted<unknown> {
  return async ({ tenant }, work) => {
    const text = tenantCodec.encode(tenant)
    if (!text.ok) return false
    const layers = (await settings()?.layersOf(text.value, sessionHandoffSettings)) ?? 'unknown'
    return layers !== 'unknown' && handoffsLiftedBy(layers.sources, work)
  }
}

/** Whether the limit of the handoffs is lifted for a work thread, by the setting Session declares. */
export const sessionHandoffsRow = defineRow({
  row: 'session-handoffs',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [handoffsLiftedKey],
    injects: [tenantIndependentSettingsKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  async body(ctx: Context) {
    ctx.plugin(sessionHandoffSettingsPlugin)
    new SessionHandoffsLifted(
      ctx,
      handoffsLiftedReader(() => ctx.get(tenantIndependentSettingsKey)),
    )
    return { stop: async () => ({ kind: 'settled' as const }) }
  },
})
