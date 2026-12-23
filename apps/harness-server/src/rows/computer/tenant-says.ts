import type { Context } from '@deepseek-ai/cordis'
import { KEEP_OUT_ITEM, keepOutSettings, type TenantSays } from '@omne-harness/computer'
import { readListChanges, releaseTargetIn } from '@omne-harness/computer-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { PermissionRuleSchema } from '@omne-harness/permissions'
import { SettingDefinitionsSchema } from '@omne-harness/settings'
import { releaseToolHolding } from '../../entry/permission-declarations.ts'
import { tenantIndependentSettingsKey } from '../governance/independent-settings-service.ts'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'

export const keepOutDefinition = SettingDefinitionsSchema.parse(keepOutSettings)
const COMPUTER = releaseToolHolding('Computer')

const deniedIn = (rule: unknown): readonly string[] =>
  (PermissionRuleSchema.parse(rule).targets ?? [])
    .filter(({ pick }) => pick === 'deny')
    .map(({ target }) => target)

/** The changes a tenant made to the list, and what it denied for good on a card, each as it is stored now. */
export const tenantSaysOf = (ctx: Context): TenantSays => ({
  async changes(tenant) {
    const values = await ctx
      .get(tenantIndependentSettingsKey, false)
      ?.valuesOf(tenant, keepOutDefinition)
    return values === undefined || values === 'unknown'
      ? undefined
      : readListChanges(values[KEEP_OUT_ITEM] ?? [])
  },
  async denied(tenant) {
    const who = tenantCodec.parse(tenant)
    if (!who.ok) return undefined
    const values = await ctx.get(tenantAssetSettingsKey, false)?.valuesOf(who.value, COMPUTER)
    return values === undefined || values === 'unknown'
      ? undefined
      : Object.values(values).flatMap(deniedIn).map(releaseTargetIn)
  },
})
