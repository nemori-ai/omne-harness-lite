import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import { releaseToolHolding } from '../../entry/permission-declarations.ts'
import type { ToolSettingReads } from '../../entry/tool-limits.ts'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import { toolOperatorSettingsKey } from './operator-settings.ts'

/** The services of the tree are taken at each read. */
export function toolSettingReadsOf(ctx: Context): ToolSettingReads {
  return {
    operatorSettings: tool => ctx.get(toolOperatorSettingsKey)?.read(tool),
    async tenantSettings(tenant, tool) {
      const values = await ctx
        .get(tenantAssetSettingsKey, false)
        ?.valuesOf(tenant, releaseToolHolding(tool))
      return values === undefined || values === 'unknown'
        ? fail(`the settings of ${tool} in the tenant cannot be read now`)
        : succeed(values)
    },
  }
}
