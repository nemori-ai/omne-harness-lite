import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import {
  handoffsLiftedBy,
  handoffLimitKey,
  sessionHandoffSettings,
  sessionHandoffSettingsPlugin,
  SessionHandoffLimit,
  type HandoffLimit,
} from '@omne-harness/session-adapters/cordis'
import { z } from 'zod'
import { defineRow } from '../../row.ts'
import {
  tenantIndependentSettingsKey,
  type TenantIndependentSettingsService,
} from '../governance/independent-settings-service.ts'

/** What the tenant set, and inside it what the work thread has of its own. Null where the tenant's cannot be read: a lock could be there. */
export function handoffsLiftedReader(
  settings: () => Pick<TenantIndependentSettingsService, 'layersOf'> | undefined,
): HandoffLimit<unknown>['lifted'] {
  return async ({ tenant }, work) => {
    const text = tenantCodec.encode(tenant)
    if (!text.ok) return null
    const layers = (await settings()?.layersOf(text.value, sessionHandoffSettings)) ?? 'unknown'
    return layers === 'unknown' ? null : handoffsLiftedBy(layers.sources, work)
  }
}

const rowConfig = z.strictObject({ limit: z.int().positive() })

/** How often a work thread hands off, by the deployment, and whether that is lifted, by the setting Session declares. */
export const sessionHandoffsRow = defineRow({
  row: 'session-handoffs',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [handoffLimitKey],
    injects: [tenantIndependentSettingsKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'body', phase: 'composition' },
  Config: rowConfig,
  async body(ctx: Context, raw) {
    const { limit } = rowConfig.parse(raw)
    ctx.plugin(sessionHandoffSettingsPlugin)
    new SessionHandoffLimit(ctx, {
      most: limit,
      lifted: handoffsLiftedReader(() => ctx.get(tenantIndependentSettingsKey)),
    })
    return { stop: async () => ({ kind: 'settled' as const }) }
  },
})
