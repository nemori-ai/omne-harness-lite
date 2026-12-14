import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { CONVERTER_CATEGORY, createConverterDefinitions } from '@omne-harness/media-adapters'
import { converterCategoryPlugin } from '@omne-harness/media-adapters/cordis'
import {
  MediaConverterDefinitionsService,
  mediaConverterDefinitionsKey,
} from '@omne-harness/media-cordis-contract/cordis'
import { mediaConvertersPoint } from '@omne-harness/media-cordis-contract/cordis'
import { converterLayersOf, officialConverterItems } from '../../assets/converters.ts'
import { defineRow } from '../../row.ts'
import { askerLayersOf } from '../tenant-assets/asker-layers.ts'
import { tenantAssetsKey } from '../tenant-assets/service.ts'
import { z } from 'zod'

/** Whether the release reads videos: a decoder is configured, so the video definition comes with the others. */
export const mediaConvertersConfig = z.strictObject({ decoder: z.boolean().default(false) })

class ConverterDefinitions extends MediaConverterDefinitionsService {
  readonly resolve: MediaConverterDefinitionsService['resolve']
  constructor(ctx: Context) {
    super(ctx)
    const layersOf = converterLayersOf(askerLayersOf(ctx, CONVERTER_CATEGORY))
    this.resolve = createConverterDefinitions({ layersOf }).resolve
  }
}

/** Converter definitions are assets: the category, the release's own, and which one is in force. */
export const mediaConvertersRow = defineRow({
  row: 'media-converters',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [mediaConverterDefinitionsKey],
    injects: [tenantAssetsKey, assetCategoriesKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'media-converters',
    inject: [tenantAssetsKey, assetCategoriesKey],
    Config: mediaConvertersConfig,
    apply(ctx: Context, raw: unknown) {
      const { decoder } = mediaConvertersConfig.parse(raw ?? {})
      ctx.plugin(converterCategoryPlugin)
      ctx.assetCategories.bring(mediaConvertersPoint.name, officialConverterItems(decoder))
      new ConverterDefinitions(ctx)
    },
  },
})
