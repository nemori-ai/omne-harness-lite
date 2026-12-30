import type { Context, Plugin } from '@deepseek-ai/cordis'
import { agentCacheWarmthKey, CacheWarmthService } from '@omne-harness/agent-cordis-contract/cordis'
import { cacheWarmthSettings, warmthWishOf } from '@omne-harness/agent-host-local'
import type { TenantId } from '@omne-harness/legal-identity'
import { succeed } from '@omne-harness/operation-result'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { independentValuesOf } from '../governance/independent-values.ts'

const NONE = Object.freeze({ runningMs: 0, idleMs: 0 })

/** What this tenant wants of the warmth of a chain, read at each run; an unreadable setting leaves the default. */
class CacheWarmthImpl extends CacheWarmthService<unknown> {
  readonly wish: CacheWarmthService<unknown>['wish']
  constructor(ctx: Context) {
    super(ctx)
    this.wish = async ({ tenant }: Readonly<{ tenant: TenantId }>) => {
      const settings = ctx.get(tenantIndependentSettingsKey, false)
      if (settings === undefined) return succeed(NONE)
      return succeed(warmthWishOf(await independentValuesOf(settings, tenant, cacheWarmthSettings)))
    }
  }
}

export const cacheWarmthPlugin: Plugin.Object = {
  name: 'agent-cache-warmth',
  provide: agentCacheWarmthKey,
  apply(ctx: Context) {
    new CacheWarmthImpl(ctx)
  },
}
