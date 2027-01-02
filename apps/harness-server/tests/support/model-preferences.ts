import type { Context } from '@deepseek-ai/cordis'
import type { ProviderName } from '@omne-harness/model-contract'
import {
  CATALOG_KINDS,
  MODEL_PROVIDER_CATEGORY,
  MODEL_SWITCHES,
  type CatalogKind,
} from '@omne-harness/model-contract/provider-asset'
import { modelPreferencesKey } from '@omne-harness/model-cordis-contract/cordis'
import { officialCatalog, officialSupplierProviders } from '@omne-harness/model-host-local'
import { serveModelPreferences } from '@omne-harness/model-host-local/cordis'
import { defineRow } from '../../src/row.ts'
import {
  TenantAssetSettingsService,
  tenantAssetSettingsKey,
} from '../../src/rows/governance/tenant-settings-service.ts'

// Trees whose cases are about something other than a tenant's choice of models: every model of every
// provider the release brings is on.

const PROVIDERS = officialSupplierProviders()

type Models = Readonly<Record<CatalogKind, ReadonlySet<string>>>
const modelsOf = (provider: ProviderName): Models => {
  const catalog = officialCatalog(provider, () => true)
  const ofKind = (kind: CatalogKind) =>
    new Set(catalog.filter(entry => entry.kind === kind).map(entry => entry.model))
  return {
    llm: ofKind('llm'),
    decisions: ofKind('decisions'),
    live: ofKind('live'),
    generation: ofKind('generation'),
    embedding: ofKind('embedding'),
    rerank: ofKind('rerank'),
  }
}
// Building a catalog makes every official model anew, and a tree reads its preferences for each route it resolves.
const ALL_ON: ReadonlyMap<string, Models> = new Map(
  PROVIDERS.map(provider => [provider, modelsOf(provider)]),
)
const allOn = (provider: string): Models => {
  const on = ALL_ON.get(provider)
  if (on === undefined) throw new Error(`${provider} is no provider of the release`)
  return on
}

/** Serves the preferences directly, for a tree without the model-credential row. */
export const everyModelOnRow = defineRow({
  row: 'every-model-on',
  implementation: 'real',
  manifest: { provides: [modelPreferencesKey], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'every-model-on',
    apply(ctx: Context) {
      serveModelPreferences(ctx, {
        read: async ({ provider }) => ({
          ok: { enabled: allOn(provider), efforts: new Map() },
        }),
      })
    },
  },
})

/** The tenant's switches with every model on, for a tree with the model-credential row. */
export const everyModelSwitchedOnRow = defineRow({
  row: 'every-model-switched-on',
  implementation: 'real',
  manifest: { provides: [tenantAssetSettingsKey], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'every-model-switched-on',
    apply(ctx: Context) {
      const views = PROVIDERS.map(provider => ({
        owner: { kind: 'asset', category: MODEL_PROVIDER_CATEGORY, name: provider },
        item: MODEL_SWITCHES,
        kind: 'ordinary',
        effective: {
          value: {
            kind: 'set',
            value: Object.fromEntries(
              CATALOG_KINDS.map(kind => [
                kind,
                Object.fromEntries([...allOn(provider)[kind]].map(model => [model, true])),
              ]),
            ),
          },
        },
      }))
      class EveryModelSwitchedOn extends TenantAssetSettingsService {
        readonly items = async (query: object) =>
          views.filter(
            view =>
              !('asset' in query) ||
              view.owner.name === (query.asset as { name: string } | undefined)?.name,
          ) as never
        readonly rows = this.items
        readonly revision = () => '0'
        readonly declared = async () => 'unknown' as const
        readonly valuesOf = async () => ({})
        readonly declaredHolding = async () => 'unknown' as const
        readonly refusalOf = async () => undefined
      }
      new EveryModelSwitchedOn(ctx)
    },
  },
})
