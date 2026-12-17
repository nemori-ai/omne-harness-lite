import type { Context } from '@deepseek-ai/cordis'
import {
  assetCategoriesKey,
  assetCategoryContributionsKey,
} from '@omne-harness/assets-cordis-contract'
import {
  assetCategoriesPlugin,
  assetCategoryContributionsPlugin,
} from '@omne-harness/assets-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { defineRow } from '../../row.ts'

export const assetCategoriesRow = defineRow({
  row: 'asset-categories',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [assetCategoriesKey, assetCategoryContributionsKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  contracts: { [assetCategoryContributionsKey]: `${assetCategoryContributionsKey}/1` },
  forExternalRows: [assetCategoryContributionsKey],
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'asset-categories',
    inject: [dynamisKey],
    apply(ctx: Context) {
      ctx.plugin(assetCategoriesPlugin)
      ctx.plugin(assetCategoryContributionsPlugin)
    },
  },
})
