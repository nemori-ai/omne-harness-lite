import type { Context, Plugin } from '@deepseek-ai/cordis'
import { RequestContextProvider } from '@omne-harness/request-context-cordis/cordis'
import {
  requestContextKey,
  requestContextTrustKey,
} from '@omne-harness/request-context-cordis-contract/cordis'
import { z } from 'zod'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import type { ScopeRef } from '@omne-harness/request-context-contract'
import { staticScopeTenant } from '@omne-harness/static-scope-holder'
import { TENANT_SCOPE_KIND } from '@omne-harness/static-scope-holder/cordis'
import { tenantText } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'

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

const plugin: Plugin.Object = {
  name: 'request-context',
  inject: [requestContextTrustKey, dynamisKey],
  Config: requestContextRowConfig,
  async apply(ctx: Context, config: RequestContextRowConfig) {
    await ctx.plugin(RequestContextProvider, {
      tenantOf,
      ...(config.selection === undefined ? {} : { selection: config.selection as never }),
    })
  },
}

export const requestContextRow = defineRow({
  row: 'request-context',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [requestContextKey],
    injects: [requestContextTrustKey, dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
