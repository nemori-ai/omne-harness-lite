import { LOOP_DEFINITION_CATALOG } from './loop-catalog.ts'
import { parseLoopGraph } from './loop-check.ts'
import { writtenNames } from './loop-fit.ts'
import { loopCalls, type LoopRegion } from './loop-graph.ts'
import type { LoopData } from './loop-record.ts'

/** The name of the official live loop: a loop written by this name is live wherever it is named. */
export const LIVE_LOOP_NAME = 'live'

/** Whether a loop is live: its graph opens a live call somewhere (AG-66). */
export function isLiveLoop(graph: LoopRegion): boolean {
  return loopCalls(graph).some(([, node]) => node.entry === 'live_open')
}

/** The same of the graph of a loop definition; a graph that does not pass the check runs nowhere and is not live. */
export function isLiveLoopGraph(raw: LoopData): boolean {
  const parsed = parseLoopGraph(raw, LOOP_DEFINITION_CATALOG)
  return 'ok' in parsed && isLiveLoop(parsed.ok)
}

export type LiveLoopDispatch = Readonly<{ node: string; loop: string }>

/** The loops a live loop dispatches to by a name its agent nodes write, by node; none for a loop that is not live. A name from the data is judged when the call is issued. */
export function liveLoopDispatches(graph: LoopRegion): readonly LiveLoopDispatch[] {
  if (!isLiveLoop(graph)) return []
  return loopCalls(graph).flatMap(([node, call]) =>
    call.entry === 'agent' ? writtenNames(call, 'loop').map(loop => ({ node, loop })) : [],
  )
}
