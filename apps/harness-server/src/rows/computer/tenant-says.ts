import { setTimeout as sleep } from 'node:timers/promises'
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

/** The store answers a read within a time limit of its own, which a busy machine passes now and then. */
const AGAIN_AFTER_MS = [200, 600, 1_200]

/** What is stored, read again a few times while the settings do not tell; undefined where they do not even then. */
async function told<T extends object>(
  read: () => Promise<T | 'unknown' | undefined>,
  wait: (ms: number) => Promise<unknown>,
): Promise<T | undefined> {
  let values = await read()
  for (const ms of AGAIN_AFTER_MS) {
    if (values !== 'unknown') break
    await wait(ms)
    values = await read()
  }
  return values === 'unknown' ? undefined : values
}

/** The changes a tenant made to the list, and what it denied for good on a card, each as it is stored now. */
export const tenantSaysOf = (
  ctx: Context,
  wait: (ms: number) => Promise<unknown> = sleep,
): TenantSays => ({
  async changes(tenant) {
    const values = await told(
      async () => ctx.get(tenantIndependentSettingsKey, false)?.valuesOf(tenant, keepOutDefinition),
      wait,
    )
    return values && readListChanges(values[KEEP_OUT_ITEM] ?? [])
  },
  async denied(tenant) {
    const who = tenantCodec.parse(tenant)
    if (!who.ok) return undefined
    const values = await told(
      async () => ctx.get(tenantAssetSettingsKey, false)?.valuesOf(who.value, COMPUTER),
      wait,
    )
    return values && Object.values(values).flatMap(deniedIn).map(releaseTargetIn)
  },
})
