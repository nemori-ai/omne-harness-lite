import { MediaModelStorePlugin } from '@omne-harness/media-adapters/cordis'
import { mediaKey } from '@omne-harness/media-cordis-contract/cordis'
import { modelProductStoreKey } from '@omne-harness/model-cordis-contract/cordis'
import { defineRow } from '../../row.ts'

/** Media keeps what a generation made, for Model. Without this row a generation that makes a product fails. */
export const mediaModelStoreRow = defineRow({
  row: 'media-model-store',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [modelProductStoreKey],
    injects: [mediaKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: MediaModelStorePlugin,
})
