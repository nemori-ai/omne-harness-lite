import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import {
  SessionInputSourcesService,
  sessionInputSourcesKey,
} from '@omne-harness/session-cordis-contract/cordis'
import { tenantScope } from '../../entry/tenant-scope.ts'
import { defineRow } from '../../row.ts'

export const sessionInputSourcesRow = defineRow({
  row: 'session-input-sources',
  implementation: 'real',
  manifest: {
    provides: [sessionInputSourcesKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'session-input-sources',
    inject: [dynamisKey],
    apply(ctx: Context) {
      new SessionInputSourcesService(ctx, tenantScope)
    },
  },
})
