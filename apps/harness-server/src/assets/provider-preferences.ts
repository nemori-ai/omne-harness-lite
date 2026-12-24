import type { Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  MODEL_PROVIDER_CATEGORY,
  MODEL_REASONING_EFFORTS,
  MODEL_SWITCHES,
  preferencesOf,
} from '@omne-harness/model-contract/provider-asset'
import type { ModelPreferencesPort } from '@omne-harness/model-contract/provider'
import {
  tenantAssetSettingsKey,
  type TenantAssetSettingsService,
} from '../rows/governance/tenant-settings-service.ts'
import { releaseProvider } from './model-providers.ts'

const UNAVAILABLE = Object.freeze({ failure: Object.freeze({ kind: 'unavailable' as const }) })
const KEPT_MAX = 512

/** One provider's ordinary setting values of one tenant, by item. */
type Values = ReadonlyMap<string, unknown>
type Views = Exclude<Awaited<ReturnType<TenantAssetSettingsService['items']>>, 'unknown'>

function valuesOf(views: Views): Values {
  const values = new Map<string, unknown>()
  for (const view of views) {
    if (view.owner.kind !== 'asset' || view.kind !== 'ordinary') continue
    const { value } = view.effective
    values.set(view.item, value.kind === 'set' ? value.value : undefined)
  }
  return values
}

// A tenant's two settings on a release provider, read from that provider's holding alone; settings it does
// not hold yet leave the release default, a read that fails is unavailable. A read is kept until the
// tenant's settings are written.
export function createProviderPreferences(ctx: Context): ModelPreferencesPort {
  const kept = new Map<string, Readonly<{ stamp: string | undefined; values: Values }>>()

  async function providerValues(tenant: TenantId, provider: string): Promise<Values | undefined> {
    const settings = ctx.get(tenantAssetSettingsKey, false)
    if (settings === undefined) return undefined
    const encoded = tenantCodec.encode(tenant)
    const key = encoded.ok ? JSON.stringify([encoded.value, provider]) : undefined
    const stamp = settings.revision(tenant)
    const have = key === undefined ? undefined : kept.get(key)
    if (stamp !== undefined && have?.stamp === stamp) return have.values
    const views = await settings.items({
      tenant,
      asset: { category: MODEL_PROVIDER_CATEGORY, name: provider },
    })
    if (views === 'unknown') return undefined
    const values = valuesOf(views)
    if (key === undefined) return values
    kept.delete(key)
    if (stamp !== undefined) kept.set(key, { stamp, values })
    if (kept.size > KEPT_MAX) kept.delete(kept.keys().next().value as string)
    return values
  }

  return {
    async read({ provider, access }) {
      const release = releaseProvider(provider)
      if (release === undefined) return UNAVAILABLE
      const values = await providerValues(access.tenant, provider)
      if (values === undefined) return UNAVAILABLE
      return {
        ok: preferencesOf(
          release.body,
          values.get(MODEL_SWITCHES),
          values.get(MODEL_REASONING_EFFORTS),
        ),
      }
    },
  }
}
