import { createRuntimeContextPlugin } from '@omne-harness/runtime-context-cordis/cordis'
import {
  runtimeContextKey,
  runtimeContextTrustKey,
} from '@omne-harness/runtime-context-cordis-contract/cordis'
import { defineRow } from '../../row.ts'

export const runtimeContextRow = defineRow({
  row: 'runtime-context',
  implementation: 'real',
  swap: {
    way: 'restart',
    why: 'the data supply every row reads through: replacing it takes the whole tree again',
  },
  manifest: {
    provides: [runtimeContextKey],
    injects: [runtimeContextTrustKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: createRuntimeContextPlugin(),
})
