import type { Context } from '@deepseek-ai/cordis'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { defineRow } from '../../row.ts'
import { assetStudioExemplar } from './exemplar.ts'

export const assetCategoriesRow = defineRow({
  row: 'asset-categories',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [assetCategoriesKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'asset-categories-row',
    inject: [dynamisKey],
    apply(ctx: Context) {
      ctx.plugin(assetCategoriesPlugin)
      ;(ctx.get(dynamisKey) as DynamisService).put([assetStudioExemplar])
    },
  },
})
