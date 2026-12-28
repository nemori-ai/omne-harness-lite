import {
  definitionLoopStanding,
  isLiveLoopGraph,
  loopLackText,
  withLoopFacts,
  type Access,
  type Adoption,
  type LoopData,
  type LoopStanding,
  type Reply,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import type { LoopEngineDependencies } from './drive.ts'
import { liveDispatchBlock } from './live-loops.ts'

export type ToolBlock = Readonly<{ by: string; reason: string }>

async function reaches<P>(
  { loops }: Pick<LoopEngineDependencies<P, never>, 'loops'>,
  access: Access<P>,
  standing: LoopStanding,
  tool: string,
): Reply<boolean> {
  if (standing.tools.includes(tool)) return succeed(true)
  const asks = { tools: [tool], definitions: [], modelKinds: [], workflows: [] }
  const given = await loops.definitions.facts({ ...access, asks })
  return 'failure' in given
    ? given
    : succeed(withLoopFacts(standing, given.ok).tools.includes(tool))
}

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
  // AG-57: a loop reaches the tools an agent of its definition reaches and no other, also when its data names the tool.
  const reached = await reaches(deps, access, definitionLoopStanding(adopted.ok.definition), tool)
  if ('failure' in reached) return reached
  if (!reached.ok)
    return succeed({ by: 'definition', reason: loopLackText({ what: 'tool', name: tool }) })
  if (!isLiveLoopGraph(graph)) return succeed(null)
  const live = await liveDispatchBlock(deps.loops.definitions, access, tool, request)
  return succeed(live === null ? null : { by: 'live-loop', reason: live })
}
