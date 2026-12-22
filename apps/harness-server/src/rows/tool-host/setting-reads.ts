import type { Context } from '@deepseek-ai/cordis'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ToolSettingReads } from '../../entry/tool-limits.ts'
import { tenantActingSettingsKey } from '../governance/tenant-settings-service.ts'
import { toolOperatorSettingsKey } from './operator-settings.ts'

/** The services of the tree are taken at each read. */
export function toolSettingReadsOf(ctx: Context): ToolSettingReads {
  return {
    operatorSettings: tool => ctx.get(toolOperatorSettingsKey)?.read(tool),
    async tenantSettings({ principal, tenant }, tool) {
      const acting = ctx.get(tenantActingSettingsKey, false)
      if (acting === undefined) return fail('the settings of the tenant are not served')
      const views = await acting.list({
        principal,
        tenant,
        asset: { category: 'tool', name: tool },
      })
      if (views === 'not-visible') return succeed({})
      if (typeof views === 'string') return fail(`the settings of ${tool} are ${views}`)
      return succeed(
        Object.fromEntries(
          views.flatMap(view =>
            view.kind === 'ordinary' &&
            view.effective.source !== 'default' &&
            view.effective.value.kind === 'set'
              ? [[view.item, view.effective.value.value]]
              : [],
          ),
        ),
      )
    },
  }
}
