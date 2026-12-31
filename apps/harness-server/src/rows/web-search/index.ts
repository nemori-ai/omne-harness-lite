import { Service, type Context } from '@deepseek-ai/cordis'
import { capabilityId, collectCandidates, evaluate, officialAssetRef } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { categoryContributionPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { tenantCodec } from '@omne-harness/legal-identity'
import { canonicalDigest } from '@omne-harness/tool'
import {
  exaSearchCodec,
  searxngSearchCodec,
  jinaSearchCodec,
  deepseekSearchCodec,
  kimiBasicSearchCodec,
  kimiProSearchCodec,
} from '@omne-harness/tool-host-local/web'
import { holdingKey } from '../../assets/official-holdings.ts'
import { releaseToolHolding } from '../../entry/permission-declarations.ts'
import { defineRow } from '../../row.ts'
import { tenantAssetSettingsKey } from '../governance/tenant-settings-service.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import {
  searchConfigurationSelectionSchema,
  officialSearchItems,
  parseWebSearchConfiguration,
  releaseSearchConfigurations,
  WEB_SEARCH_CATEGORY,
  webSearchBodyContract,
  webSearchCategoryDisplay,
  webSearchConfigurationsPoint,
  heldSearchConfigurationSchema,
} from './category.ts'
import { searchCredentialKey } from './credentials.ts'
import type {
  SearchConfigurationBinding,
  SearchConfigurations,
  SearchConfigurationResolution,
  SearchConfigurationSelection,
} from './contracts.ts'
import { WebSearchEnginesService } from './engines.ts'
export { webSearchEnginesKey, WebSearchEnginesService } from './engines.ts'
/** The configuration of that name as the release installs it for a tenant. */
function preinstalled(name: string, tenant: string): SearchConfigurationSelection | undefined {
  const official = releaseSearchConfigurations().find(item => item.name === name)
  return official === undefined
    ? undefined
    : {
        ...official.holding.ref,
        holdingRef: `harness.preinstalled.${WEB_SEARCH_CATEGORY}.${name}`,
        tenant,
      }
}
async function readSearchConfiguration(
  ctx: Context,
  layersOf: ReturnType<typeof askerLayersOf>,
  { tenant, selection }: Parameters<SearchConfigurations['resolve']>[0],
): Promise<
  | Readonly<{
      kind: 'configured'
      binding: Omit<SearchConfigurationBinding, 'engine' | 'digest' | 'credential'>
    }>
  | Extract<SearchConfigurationResolution, { kind: 'unavailable' }>
> {
  const unavailable = (
    reason: string,
  ): Extract<SearchConfigurationResolution, { kind: 'unavailable' }> => ({
    kind: 'unavailable',
    reason,
  })
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) return unavailable('invalid tenant')
  const settings = ctx.get(tenantAssetSettingsKey)
  if (settings === undefined) return unavailable('configuration settings unavailable')
  let selected = selection
  if (selected === undefined) {
    const web = await settings.valuesOf(tenant, releaseToolHolding('Web'))
    if (web === 'unknown') return unavailable('Web selection settings unavailable')
    const preference = web['searchConfiguration']
    if (preference === undefined) {
      selected = preinstalled('Exa', encoded.value)
      if (selected === undefined) return unavailable('official search configuration absent')
    } else {
      const parsed = searchConfigurationSelectionSchema.safeParse(preference)
      if (!parsed.success) return unavailable('invalid Web search selection')
      selected = parsed.data
    }
  }
  if (selected.asset.category !== WEB_SEARCH_CATEGORY)
    return unavailable('wrong configuration category')
  if (selected.tenant !== encoded.value) return unavailable('selection belongs to another tenant')
  const layers = await layersOf({ tenant })
  const id = capabilityId(WEB_SEARCH_CATEGORY, selected.asset.name)
  if (!layers || !id.ok) return unavailable('configuration sources unavailable')
  const assets = await ctx.get(tenantAssetsKey)?.open(encoded.value)
  const held = await assets?.readHeldCapability({ capability: id.id })
  if (
    held === undefined ||
    held.kind !== 'holding' ||
    held.holding.state !== 'held' ||
    held.holding.holdingRef !== selected.holdingRef
  )
    return unavailable('selected configuration holding changed')
  const candidates = await collectCandidates(layers.sources, id.id)
  if (
    candidates.some(
      layer =>
        layer.state === 'read' && new Set(layer.candidates.map(c => JSON.stringify(c))).size > 1,
    )
  )
    return unavailable('configuration name conflict')
  const picked = evaluate({ layers: candidates, eligible: () => 'yes' })
  if (picked.kind !== 'winner') return unavailable('selected configuration unavailable or disabled')
  const body = await layers.body(picked.candidate)
  const parsed = parseWebSearchConfiguration(body)
  if (!parsed.success) return unavailable('invalid configuration')
  const release = releaseSearchConfigurations().find(item => item.name === selected.asset.name)
  const isOfficial =
    release !== undefined &&
    (picked.candidate.asset === `harness.${WEB_SEARCH_CATEGORY}.${selected.asset.name}` ||
      picked.candidate.asset === officialAssetRef(WEB_SEARCH_CATEGORY, selected.asset.name))
  const declared = isOfficial
    ? undefined
    : await settings.declaredHolding(tenant, {
        category: WEB_SEARCH_CATEGORY,
        name: selected.asset.name,
      })
  if (declared === 'unknown') return unavailable('configuration settings unavailable')
  const declaration = isOfficial ? release.holding.ref : declared?.ref
  if (
    !declaration ||
    declaration.asset.category !== selected.asset.category ||
    declaration.asset.name !== selected.asset.name ||
    declaration.holding.providerId !== selected.holding.providerId ||
    declaration.holding.definitionId !== selected.holding.definitionId
  )
    return unavailable('selected configuration holding changed')
  const overrides = await settings.valuesOf(tenant, selected.holdingRef)
  if (overrides === 'unknown') return unavailable('configuration settings unreadable')
  const config = heldSearchConfigurationSchema.safeParse({ ...parsed.data, ...overrides })
  if (!config.success) return unavailable('invalid configuration settings')
  const revision = canonicalDigest(overrides)
  return {
    kind: 'configured',
    binding: {
      tenant,
      holding: declaration,
      holdingRef: selected.holdingRef,
      selection: selected,
      asset: picked.candidate.asset,
      version: picked.candidate.version,
      revision,
      configuration: config.data,
    },
  }
}

export class WebSearchConfigurationsService extends Service implements SearchConfigurations {
  static readonly provide = 'webSearchConfigurations'
  readonly resolve: SearchConfigurations['resolve']
  readonly reading: SearchConfigurations['reading']
  readonly validateSelection: (
    input: Parameters<SearchConfigurations['resolve']>[0],
  ) => Promise<
    Readonly<{ kind: 'valid' }> | Extract<SearchConfigurationResolution, { kind: 'unavailable' }>
  >
  constructor(ctx: Context) {
    super(ctx, WebSearchConfigurationsService.provide)
    const layersOf = askerLayersOf(ctx, WEB_SEARCH_CATEGORY)
    this.validateSelection = async input => {
      const result = await readSearchConfiguration(ctx, layersOf, input)
      return result.kind === 'configured' ? { kind: 'valid' } : result
    }
    this.resolve = async input => {
      const result = await readSearchConfiguration(ctx, layersOf, input)
      if (result.kind !== 'configured') return result
      const base = result.binding
      const { configuration, tenant } = base
      const engine = ctx.get('webSearchEngines')?.resolve(configuration.engine, tenant)
      if (!engine)
        return { kind: 'unavailable', reason: 'search implementation absent or conflicted' }
      try {
        if (!(await Promise.resolve(engine.codec.acceptsConfiguration(configuration.options))))
          return { kind: 'unavailable', reason: 'unsupported search options' }
      } catch {
        return { kind: 'unavailable', reason: 'search implementation could not validate options' }
      }
      const credential = configuration.credentials[0]
      return {
        kind: 'resolved',
        binding: {
          ...base,
          engine,
          digest: canonicalDigest({
            configuration,
            revision: base.revision,
            engine: engine.generation,
          }),
          credential:
            credential === undefined
              ? null
              : {
                  key: searchCredentialKey(
                    holdingKey({ layer: 'tenant', tenant }, base.holding.holding, credential.item),
                    configuration,
                    base.holdingRef,
                  ),
                  header: credential.header,
                  ...(credential.scheme === undefined ? {} : { scheme: credential.scheme }),
                  target: configuration.target,
                },
        },
      }
    }
    this.reading = async tenant => {
      const encoded = tenantCodec.encode(tenant)
      const selection = encoded.ok ? preinstalled('Jina', encoded.value) : undefined
      if (selection === undefined) return undefined
      const held = await this.resolve({ tenant, selection })
      return held.kind === 'resolved' && held.binding.configuration.readWithheldPages
        ? held.binding
        : undefined
    }
  }
}
export const webSearchConfigurationsKey = WebSearchConfigurationsService.provide
const category = categoryContributionPlugin(
  'web-search-category',
  {
    contract: webSearchBodyContract(),
    display: webSearchCategoryDisplay,
  },
  webSearchConfigurationsPoint,
)
export const webSearchRow = defineRow({
  row: 'web-search',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [webSearchConfigurationsKey, 'webSearchEngines'],
    injects: [tenantAssetsKey, assetCategoriesKey, dynamisKey, tenantAssetSettingsKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'web-search',
    inject: [tenantAssetsKey, assetCategoriesKey, dynamisKey, tenantAssetSettingsKey],
    apply(ctx: Context) {
      ctx.plugin(category)
      ctx.assetCategories.bring(webSearchConfigurationsPoint.name, officialSearchItems())
      new WebSearchEnginesService(ctx)
      ctx.plugin({
        name: 'web-search-official-engines',
        inject: ['webSearchEngines'],
        apply(inner: Context) {
          inner.webSearchEngines.register('exa', exaSearchCodec)
          inner.webSearchEngines.register('searxng', searxngSearchCodec)
          inner.webSearchEngines.register('jina', jinaSearchCodec)
          inner.webSearchEngines.register('deepseek', deepseekSearchCodec)
          inner.webSearchEngines.register('kimi-basic', kimiBasicSearchCodec)
          inner.webSearchEngines.register('kimi-pro', kimiProSearchCodec)
        },
      })
      new WebSearchConfigurationsService(ctx)
    },
  },
})
declare module '@deepseek-ai/cordis' {
  interface Context {
    webSearchEngines: WebSearchEnginesService
    webSearchConfigurations: WebSearchConfigurationsService
  }
}
