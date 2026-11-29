import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import { assetCategoriesPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { defineRow } from '../../row.ts'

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
  plugin: assetCategoriesPlugin,
})
