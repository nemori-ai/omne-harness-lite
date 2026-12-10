import type { Context, Plugin } from '@deepseek-ai/cordis'
import { RequestContextProvider } from '@omne-harness/request-context-cordis/cordis'
import {
  requestContextKey,
  requestContextTrustKey,
} from '@omne-harness/request-context-cordis-contract/cordis'
import {
  DEFAULT_COMPACTION_POLICY,
  DEFAULT_REPRESENTATION_CONFIG,
} from '@omne-harness/request-context'
import { z } from 'zod'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import type { ScopeRef } from '@omne-harness/request-context-contract'
import { staticScopeTenant } from '@omne-harness/static-scope-holder'
import { TENANT_SCOPE_KIND } from '@omne-harness/static-scope-holder/cordis'
import { tenantText } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'

export const requestContextRowConfig = z.strictObject({
  selection: z.unknown().optional(),
  /** The share of its window the call before must have reached for a compaction to come before a prefix that must change; absent: the default of the policy. */
  compactionReloadPercent: z
    .string()
    .regex(/^(100|[1-9]?[0-9])$/u)
    .optional(),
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

/** The selection the row was given, or the default strategies with the operator's reload share. */
export function selectionOf(config: RequestContextRowConfig): unknown {
  const percent = config.compactionReloadPercent
  if (percent === undefined) return config.selection
  if (config.selection !== undefined)
    throw new TypeError('request-context: compactionReloadPercent and selection exclude each other')
  const compaction = { ...DEFAULT_COMPACTION_POLICY, reloadPercent: percent }
  return {
    compaction: { implementation: 'default', config: compaction },
    representation: { implementation: 'default', config: DEFAULT_REPRESENTATION_CONFIG },
  }
}

const plugin: Plugin.Object = {
  name: 'request-context',
  inject: [requestContextTrustKey, dynamisKey],
  Config: requestContextRowConfig,
  async apply(ctx: Context, config: RequestContextRowConfig) {
    const selection = selectionOf(config)
    await ctx.plugin(RequestContextProvider, {
      tenantOf,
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
    injects: [requestContextTrustKey, dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin,
})
