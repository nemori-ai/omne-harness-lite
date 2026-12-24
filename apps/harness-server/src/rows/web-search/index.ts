import { Service, type Context } from '@deepseek-ai/cordis'
import { capabilityId, collectCandidates, evaluate } from '@omne-harness/assets'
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
  webSearchConfigurationSchema,
} from './category.ts'
import { searchCredentialKey } from './credentials.ts'
import type {
  SearchConfigurationBinding,
  SearchConfigurations,
  SearchConfigurationResolution,
} from './contracts.ts'
import { WebSearchEnginesService } from './engines.ts'
export { webSearchEnginesKey, WebSearchEnginesService } from './engines.ts'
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
  const notNow = (reason: string) => ({ ...unavailable(reason), later: true }) as const
  const official = releaseSearchConfigurations().find(item => item.name === 'Exa')
  if (!official) return unavailable('official search configuration absent')
  const encoded = tenantCodec.encode(tenant)
  if (!encoded.ok) return unavailable('invalid tenant')
  let selected = selection
  if (selected === undefined) {
    const settings = await ctx.get(tenantAssetSettingsKey)?.items({ tenant, category: 'tool' })
    if (settings === undefined || settings === 'unknown')
      return notNow('Web selection settings unavailable')
    const preference = settings.find(
      item =>
        item.owner.kind === 'asset' &&
        item.owner.name === 'Web' &&
        item.item === 'searchConfiguration',
    )
    if (preference === undefined || preference.kind !== 'ordinary')
      return unavailable('Web selection declaration unavailable')
    if (preference.effective.value.kind === 'unset')
      selected = {
        ...official.holding.ref,
        holdingRef: 'harness.preinstalled.web-search.Exa',
        tenant: encoded.value,
      }
    else {
      const parsed = searchConfigurationSelectionSchema.safeParse(preference.effective.value.value)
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
  if (held === undefined || held.kind === 'rejected')
    return notNow('selected configuration holding unreadable')
  if (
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
  if (picked.kind === 'unavailable') return notNow('configuration sources unreadable')
  if (picked.kind !== 'winner') return unavailable('selected configuration unavailable or disabled')
  const body = await layers.body(picked.candidate)
  const parsed = parseWebSearchConfiguration(body)
  if (!parsed.success) return unavailable('invalid configuration')
  const release = releaseSearchConfigurations().find(item => item.name === selected.asset.name)
  const isOfficial =
    release !== undefined &&
    (picked.candidate.asset === `harness.${WEB_SEARCH_CATEGORY}.${selected.asset.name}` ||
      picked.candidate.asset === `official/${WEB_SEARCH_CATEGORY}/${selected.asset.name}`)
  const declared = await ctx.get(tenantAssetSettingsKey)?.declared(tenant)
  if (declared === undefined || declared === 'unknown')
    return notNow('configuration settings unavailable')
  const declaration = isOfficial
    ? release.holding.ref
    : declared.find(
        item =>
          item.ref.asset.category === WEB_SEARCH_CATEGORY &&
          item.ref.asset.name === selected.asset.name,
      )?.ref
  if (
    !declaration ||
    declaration.asset.category !== selected.asset.category ||
    declaration.asset.name !== selected.asset.name ||
    declaration.holding.providerId !== selected.holding.providerId ||
    declaration.holding.definitionId !== selected.holding.definitionId
  )
    return unavailable('selected configuration holding changed')
  const items = await ctx
    .get(tenantAssetSettingsKey)
    ?.items({ tenant, category: WEB_SEARCH_CATEGORY })
  if (items === undefined || items === 'unknown') return notNow('configuration settings unreadable')
  const own = items.filter(
    item =>
      item.owner.kind === 'asset' &&
      item.owner.category === WEB_SEARCH_CATEGORY &&
      item.owner.name === selected.asset.name,
  )
  const overrides = Object.fromEntries(
    own.flatMap(item =>
      item.kind === 'ordinary' && item.effective.value.kind === 'set'
        ? [[item.item, item.effective.value.value]]
        : [],
    ),
  )
  const config = webSearchConfigurationSchema.safeParse({ ...parsed.data, ...overrides })
  if (!config.success) return unavailable('invalid configuration settings')
  const revision = canonicalDigest(own.map(item => ({ item: item.item, revision: item.revision })))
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
                    configuration.target,
                    base.holdingRef,
                  ),
                  header: credential.header,
                  ...(credential.scheme === undefined ? {} : { scheme: credential.scheme }),
                  target: configuration.target,
                },
        },
      }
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
