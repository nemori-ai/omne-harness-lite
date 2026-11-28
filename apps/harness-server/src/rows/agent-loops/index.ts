import type { Context } from '@deepseek-ai/cordis'
import { agentLoopSelectionKey } from '@omne-harness/agent-cordis-contract/cordis'
import { loopDefinitionCategoryPlugin } from '@omne-harness/agent-host-local/cordis'
import { defineRow } from '../../row.ts'
import { LoopSelectionImpl } from './selection.ts'

export const agentLoopsRow = defineRow({
  row: 'agent-loops',
  implementation: 'real',
  manifest: { provides: [agentLoopSelectionKey], injects: [], sameProviderGroup: null },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'agentLoops',
    apply(ctx: Context) {
      ctx.plugin(loopDefinitionCategoryPlugin)
      new LoopSelectionImpl(ctx)
    },
  },
})
