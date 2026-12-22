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
      const logger = ctx.logger('usage')
      // An answer of unavailable reaches its caller without its cause; the log keeps it.
      const noted =
        (what: string) =>
        <R>(reply: R): R => {
          const failure = (reply as { failure?: { kind: string; diagnostic?: string } }).failure
          if (failure?.kind === 'unavailable') {
            const { dependency } = failure as { dependency?: unknown }
            const from = dependency === undefined ? '' : ` from ${JSON.stringify(dependency)}`
            logger.warn(`usage ${what} unavailable${from}: ${failure.diagnostic ?? ''}`)
          }
          return reply
        }
      this.query = request => usage.query(request).then(noted('query'))
      this.records = request => usage.records(request).then(noted('records'))
      this.occupancy = request => usage.occupancy(request).then(noted('occupancy'))
    }
  }
}
