import {
  definitionLoopStanding,
  isLiveLoopGraph,
  loopLackText,
  type Access,
  type Adoption,
  type LoopData,
  type Reply,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import type { LoopEngineDependencies } from './drive.ts'
import { liveDispatchBlock } from './live-loops.ts'

export type ToolBlock = Readonly<{ by: string; reason: string }>

/** Who blocks a tool the loop calls for itself before it is judged, and why; null when nobody does. */
export async function loopToolBlock<P>(
  deps: Pick<LoopEngineDependencies<P, never>, 'adoptions' | 'loops'>,
  at: Access<P> & Readonly<{ definition: Adoption; graph: LoopData }>,
  tool: string,
  request: LoopData,
): Reply<ToolBlock | null> {
  const { definition, graph, ...access } = at
  const adopted = await deps.adoptions.resolve({ ...access, adoption: definition })
  if ('failure' in adopted) return adopted
  // AG-57: a loop reaches the tools its Agent definition gives and no other, also when its data names the tool.
  if (!definitionLoopStanding(adopted.ok.definition).tools.includes(tool))
    return succeed({ by: 'definition', reason: loopLackText({ what: 'tool', name: tool }) })
  if (!isLiveLoopGraph(graph)) return succeed(null)
  const live = await liveDispatchBlock(deps.loops.definitions, access, tool, request)
  return succeed(live === null ? null : { by: 'live-loop', reason: live })
}
