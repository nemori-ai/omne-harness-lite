import type { Context, Plugin } from '@deepseek-ai/cordis'
import {
  RequestContextProvider,
  requestContextRewriteSettingsPlugin,
} from '@omne-harness/request-context-cordis/cordis'
import {
  requestContextKey,
  requestContextTrustKey,
} from '@omne-harness/request-context-cordis-contract/cordis'
import { rewriteLineOf, rewriteSettings } from '@omne-harness/request-context'
import { z } from 'zod'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import type { RewriteLines, ScopeRef } from '@omne-harness/request-context-contract'
import { staticScopeTenant } from '@omne-harness/static-scope-holder'
import { TENANT_SCOPE_KIND } from '@omne-harness/static-scope-holder/cordis'
import { tenantText } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { independentValuesOf } from '../governance/independent-values.ts'

export const requestContextRowConfig = z.strictObject({
  selection: z.unknown().optional(),
})

export type RequestContextRowConfig = z.output<typeof requestContextRowConfig>

/** The tenant a scope is in: the tenant-level scope on its chain, if any. */
function tenantOf(scope: ScopeRef): string | undefined {
  for (let at: ScopeRef | undefined = scope; at !== undefined; at = at.parent) {
    const tenant = staticScopeTenant(TENANT_SCOPE_KIND, at)
    if (tenant !== undefined) return tenantText(tenant)
  }
  return undefined
}

/** The line of a tenant as its settings have it at each ask; one that cannot be read is the default. */
function rewriteLinesOf(ctx: Context): RewriteLines {
  return {
    async lineOf(tenant) {
      const settings = ctx.get(tenantIndependentSettingsKey, false)
      return rewriteLineOf(await independentValuesOf(settings, tenant, rewriteSettings))
    },
  }
}

const plugin: Plugin.Object = {
  name: 'request-context',
  inject: [requestContextTrustKey, dynamisKey, tenantIndependentSettingsKey],
  Config: requestContextRowConfig,
  async apply(ctx: Context, config: RequestContextRowConfig) {
    const { selection } = config
    await ctx.plugin(RequestContextProvider, {
      tenantOf,
      rewrite: rewriteLinesOf(ctx),
      ...(selection === undefined ? {} : { selection: selection as never }),
    })
  },
}

export const requestContextRow = defineRow({
  row: 'request-context',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [requestContextKey],
    injects: [requestContextTrustKey, dynamisKey, tenantIndependentSettingsKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  fixed: [requestContextRewriteSettingsPlugin],
  plugin,
})
