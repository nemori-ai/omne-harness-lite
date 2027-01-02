import type { Context } from '@deepseek-ai/cordis'
import { accessRegistryKey } from '@omne-harness/access-cordis-contract/cordis'
import type { TargetTenantPrincipals, TenantSettingsPort } from '@omne-harness/assets-access'
import { createAssetsAccessPlugin } from '@omne-harness/assets-access/cordis'
import {
  assetCategoriesKey,
  assetChangesKey,
  assetManagementKey,
} from '@omne-harness/assets-cordis-contract'
import type { AssetChanges } from '@omne-harness/assets-cordis-contract/cordis'
import { principalIssuerKey } from '@omne-harness/identity/cordis'
import { defineRow } from '../../row.ts'
import { refusalForPerson } from '../../entry/refusal-words.ts'
import { tenantCodec } from '@omne-harness/legal-identity'
import { keysOf, releasedHoldings } from '../../assets/released-assets.ts'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import { tenantSettingsKey } from '../governance/tenant-settings-service.ts'
import { memberActingOfCall } from '../server-entry/identity.ts'
import { settingsSecretItemsKey } from '../settings/index.ts'
import { authorQuestionsKey } from '../tool-bindings/author-questions.ts'
import { settingsChanges } from './changes.ts'
import { unifySettings } from './settings.ts'

function targetTenantPrincipals(ctx: Context): TargetTenantPrincipals {
  const actForMember = memberActingOfCall(ctx)
  return {
    async actingFor(login, tenant) {
      const issued = await actForMember(login, tenant)
      return issued.outcome === 'issued' ? { ok: issued.principal } : { refused: issued.outcome }
    },
  }
}

function settingsOf(ctx: Context): TenantSettingsPort {
  return unifySettings({
    secrets: () => ctx.get(settingsSecretItemsKey),
    catalog: () => ctx.get(tenantSettingsKey),
    reading: () => ctx.get(tenantSettingsKey)?.reading(),
  })
}

const plugin = createAssetsAccessPlugin({
  principals: targetTenantPrincipals,
  settingsHolding: ctx => async (tenantText, row) => {
    const keys = keysOf(() => ctx.get(assetCategoriesKey)?.view)
    if (keys(row.capability.category) === undefined) return undefined
    const tenant = tenantCodec.parse(tenantText)
    if (!tenant.ok) return undefined
    if (row.origin === 'official') {
      return releasedHoldings(row.capability.category).find(
        item => item.name === row.capability.name,
      )?.holding.ref.holding
    }
    const declared = await ctx
      .get(tenantAssetSettingsKey)
      ?.declaredHolding(tenant.value, row.capability)
    return declared === undefined || declared === 'unknown' ? undefined : declared.ref.holding
  },
  hindrance: ctx => async (tenant, holdingRef, category) => {
    const published = { holdingRef, ...(category === undefined ? {} : { category }) }
    const refusal = await ctx.get(tenantAssetSettingsKey, false)?.refusalOf(tenant, published)
    return refusal && refusalForPerson(refusal)
  },
  questions: ctx => {
    const now = () => ctx.get(authorQuestionsKey, false)?.extensions
    const gone = { kind: 'unavailable' } as const
    return {
      ask: async (asker, asked) => (await now()?.ask(asker, asked)) ?? gone,
      package: async (asker, asked) => (await now()?.package(asker, asked)) ?? gone,
    }
  },
  settings: settingsOf,
  categories: ctx => ctx.get(assetCategoriesKey)?.view,
  management: ctx => ctx.get(assetManagementKey)?.management,
  changes(ctx) {
    const assets = ctx.get(assetChangesKey) as AssetChanges | undefined
    return assets === undefined
      ? undefined
      : settingsChanges(ctx, assets, () => ctx.get(tenantSettingsKey, false)?.changes)
  },
})

export const assetsAccessRow = defineRow({
  row: 'assets-access',
  implementation: 'real',
  swap: 'implementation',
  manifest: {
    provides: [],
    injects: [accessRegistryKey, principalIssuerKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    ...plugin,
    inject: [accessRegistryKey, principalIssuerKey],
  },
})
