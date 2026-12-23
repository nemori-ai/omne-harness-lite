import type { Context } from '@deepseek-ai/cordis'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { desktopFacility } from '@omne-harness/computer-contract'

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

/** Registers the desktop facility on the execution environment. */
export const desktopFacilityPlugin = {
  name: 'desktopFacility',
  Config: emptyConfig,
  inject: { [executionEnvironmentKey]: { caller: 'provider' } },
  apply(ctx: Context) {
    ctx.executionEnvironment.registerFacility(desktopFacility)
  },
}
