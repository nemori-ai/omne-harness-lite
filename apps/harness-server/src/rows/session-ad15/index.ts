import type { Context, Plugin } from '@deepseek-ai/cordis'
import { createRecoveryAccess } from '@omne-harness/execution-environment-contract'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { createSessionScopeReleasePlugin } from '@omne-harness/session-adapters/cordis'
import { sessionScopeReleaseKey } from '@omne-harness/session-cordis-contract/cordis'
import { z } from 'zod'
import { admitMaintainer } from '../../entry/execution-authorities.ts'
import { defineRow } from '../../row.ts'

export const sessionScopeReleaseConfig = z.strictObject({})

// The execution environment is taken at each release as the maintainer: away answers unavailable
// and the task stays. The recovery access is made here and admitted as a maintainer's.
const plugin: Plugin.Object = {
  name: 'session-ad15',
  Config: sessionScopeReleaseConfig,
  async apply(ctx: Context) {
    const access = createRecoveryAccess()
    admitMaintainer(ctx, access)
    const maintainer = ctx.intercept(executionEnvironmentKey, { caller: 'maintainer' })
    const environment = () => maintainer.get(executionEnvironmentKey, false) ?? null
    await ctx.plugin(createSessionScopeReleasePlugin({ environment, access }))
  },
}

export const sessionScopeReleaseRow = defineRow({
  row: 'session-ad15',
  implementation: 'real',
  swap: 'rerun',
  manifest: { provides: [sessionScopeReleaseKey], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin,
})
