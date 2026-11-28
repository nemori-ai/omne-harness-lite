import type { Context } from '@deepseek-ai/cordis'
import { loopDefinitionCategoryPlugin } from '@omne-harness/agent-host-local/cordis'
import { defineRow } from '../../row.ts'

export const agentLoopsRow = defineRow({
  row: 'agent-loops',
  implementation: 'real',
  manifest: { provides: [], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'agentLoops',
    apply(ctx: Context) {
      ctx.plugin(loopDefinitionCategoryPlugin)
    },
  },
})
