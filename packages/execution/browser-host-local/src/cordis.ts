import type { Context } from '@deepseek-ai/cordis'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { browserFacility } from '@omne-harness/browser-contract'

const emptyConfig = {
  '~standard': {
    version: 1 as const,
    vendor: 'omne-harness',
    validate(value: unknown) {
      if (value == null) return { value: {} }
      if (typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === 0)
        return { value: {} }
      return { issues: [{ message: 'configuration accepts no fields' }] }
    },
  },
}

/** Registers the browser facility of the browser contract on the execution environment. */
export const browserFacilityPlugin = {
  name: 'browserFacility',
  Config: emptyConfig,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(browserFacility)
  },
}
