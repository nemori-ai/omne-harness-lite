import type { Context } from '@deepseek-ai/cordis'
import { OFFICIAL_LOOPS } from '@omne-harness/agent'
import {
  agentLoopDefinitionsKey,
  agentLoopSelectionKey,
  agentLoopsPoint,
} from '@omne-harness/agent-cordis-contract/cordis'
import { loopDefinitionCategoryPlugin } from '@omne-harness/agent-host-local/cordis'
import { broughtDefinitionsPlugin } from '@omne-harness/assets-cordis-contract/cordis'
import { officialItem, releaseDocument } from '../../assets/official-holdings.ts'
import { defineRow } from '../../row.ts'
import { LOOP_CATEGORY } from './catalog.ts'
import { LoopDefinitionsImpl } from './definitions.ts'
import { LoopSelectionImpl } from './selection.ts'

/** The loops Agent ships, as the official definitions of their category: listed with the others, their names taken like any official name. */
const officialLoops = OFFICIAL_LOOPS.map(({ name, version, definition }) => ({
  name,
  item: officialItem(LOOP_CATEGORY, name, version),
  body: releaseDocument(definition),
}))

export const agentLoopsRow = defineRow({
  row: 'agent-loops',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [agentLoopSelectionKey, agentLoopDefinitionsKey],
    injects: [],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'agentLoops',
    apply(ctx: Context) {
      ctx.plugin(loopDefinitionCategoryPlugin)
      ctx.plugin(broughtDefinitionsPlugin('official-loops', agentLoopsPoint.name, officialLoops))
      new LoopSelectionImpl(ctx)
      new LoopDefinitionsImpl(ctx)
    },
  },
})
