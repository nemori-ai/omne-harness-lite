import {
  LIVE_FROM_LIVE,
  LIVE_LOOP_NAME,
  LOOP_DEFINITION_CATALOG,
  isLiveLoopGraph,
  liveLoopDispatches,
  parseLoopGraph,
  type Access,
  type LoopData,
  type LoopDefinitions,
  type LoopLack,
  type Reply,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { resolveLoop } from '../official-loop/index.ts'
import { isRecord } from './loop-request.ts'

/** Whether the loop of this name is live, as the definitions hold it now. A name no loop has is not: the call answers it by the rules there are. */
export async function namesLiveLoop<P>(
  definitions: LoopDefinitions<P>,
  at: Access<P>,
  name: string,
): Reply<boolean> {
  if (name === LIVE_LOOP_NAME) return succeed(true)
  const resolved = await resolveLoop(definitions, { ...at, name })
  if ('failure' in resolved)
    return resolved.failure.kind === 'unavailable' ? resolved : succeed(false)
  return succeed(isLiveLoopGraph(resolved.ok.definition.graph))
}

const field = (value: LoopData | undefined, key: string): LoopData | undefined =>
  value !== undefined && isRecord(value) ? value[key] : undefined

function dispatchedLoop(tool: string, request: LoopData): string | null {
  const given = field(request, 'arguments')
  if (tool !== 'Agents' || field(given, 'command') !== 'dispatch') return null
  const loop = field(field(given, 'params'), 'loop')
  return typeof loop === 'string' ? loop : null
}

/** Why a call of a live loop does not go out: it dispatches to a live loop (AG-66). A name not resolved goes out as it is. */
export async function liveDispatchBlock<P>(
  definitions: LoopDefinitions<P>,
  at: Access<P>,
  tool: string,
  request: LoopData,
): Promise<string | null> {
  const loop = dispatchedLoop(tool, request)
  if (loop === null) return null
  const named = await namesLiveLoop(definitions, at, loop)
  return 'ok' in named && named.ok ? `the loop ${loop} is live, and ${LIVE_FROM_LIVE}` : null
}

/** Every agent node of a live loop that writes the name of a live loop (AG-66). */
export async function liveLoopLacks<P>(
  definitions: LoopDefinitions<P>,
  at: Access<P>,
  graph: LoopData,
): Reply<readonly LoopLack[]> {
  const parsed = parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)
  if (!('ok' in parsed)) return succeed([])
  const lacks: LoopLack[] = []
  for (const { node, loop } of liveLoopDispatches(parsed.ok)) {
    const live = await namesLiveLoop(definitions, at, loop)
    if ('failure' in live) return live
    if (live.ok) lacks.push({ what: 'live-loop', node, loop })
  }
  return succeed(lacks)
}
