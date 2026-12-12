import type { Context } from '@deepseek-ai/cordis'
import { CacheWarmthService } from '@omne-harness/agent-cordis-contract/cordis'
import { cacheWarmthSettings, warmthWishOf } from '@omne-harness/agent-host-local'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { evaluateSettings } from '@omne-harness/settings'
import { succeed } from '@omne-harness/operation-result'
import {
  tenantIndependentSettingsKey,
  type TenantIndependentSettingsService,
} from '../governance/independent-settings-service.ts'

const NONE = Object.freeze({ runningMs: 0, idleMs: 0 })
const EMPTY: ReadonlyMap<string, unknown> = new Map()

async function valuesOf(
  settings: TenantIndependentSettingsService,
  tenantRef: string,
): Promise<ReadonlyMap<string, unknown>> {
  const binding = settings.bindingOf(tenantRef, cacheWarmthSettings)
  const basis = await settings.read(tenantRef, binding.request)
  if (basis === undefined || !('views' in basis)) return EMPTY
  const view = basis.views.find(each => each.target.scopeRef === tenantRef)
  if (view === undefined) return EMPTY
  const result = evaluateSettings({ definition: view.definition, sources: view.state.sources })
  if (result.kind !== 'complete') return EMPTY
  return new Map(
    result.entries.flatMap(entry =>
      entry.value.kind === 'value' ? [[entry.itemId, entry.value.value] as const] : [],
    ),
  )
}

/** What this tenant wants of the warmth of a chain, read at each run; an unreadable setting leaves the default. */
export class CacheWarmthImpl extends CacheWarmthService<unknown> {
  readonly wish: CacheWarmthService<unknown>['wish']
  constructor(ctx: Context) {
    super(ctx)
    this.wish = async ({ tenant }: Readonly<{ tenant: TenantId }>) => {
      const settings = ctx.get(tenantIndependentSettingsKey, false)
      const text = tenantCodec.encode(tenant)
      if (settings === undefined || !text.ok) return succeed(NONE)
      return succeed(warmthWishOf(await valuesOf(settings, text.value)))
    }
  }
}
