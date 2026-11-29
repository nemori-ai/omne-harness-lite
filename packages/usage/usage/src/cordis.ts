import type { Context } from '@deepseek-ai/cordis'
import type { UsageSessionScope } from '@omne-harness/usage-contract'
import {
  UsageService,
  usageSessionScopeKey,
  usageSourcesKey,
} from '@omne-harness/usage-cordis-contract/cordis'
import { createUsage, type UsageLimits } from './index.ts'

export type UsagePluginClass = {
  new (ctx: Context): UsageService<unknown>
  readonly inject: readonly string[]
}

/** The query service over the registered sources; the session scope is taken at each query. */
export function createUsagePlugin(input: Readonly<{ limits: UsageLimits }>): UsagePluginClass {
  const { limits } = input
  return class UsageProvider extends UsageService<unknown> {
    static readonly inject = [usageSourcesKey]
    readonly query: UsageService<unknown>['query']
    readonly records: UsageService<unknown>['records']
    readonly occupancy: UsageService<unknown>['occupancy']

    constructor(ctx: Context) {
      super(ctx)
      const usage = createUsage<unknown>({
        sources: () => ctx.usageSources.current(),
        sessionScope: () => ctx.get(usageSessionScopeKey) as UsageSessionScope<unknown> | undefined,
        limits,
      })
      this.query = request => usage.query(request)
      this.records = request => usage.records(request)
      this.occupancy = request => usage.occupancy(request)
    }
  }
}
