import {
  loopExitRoutes,
  loopNodeExits,
  type LoopGraph,
  type LoopRegion,
} from '@omne-harness/agent-contract'
import type { LoopEngineState, LoopRegionState } from './state.ts'

export type LoopWalked = Readonly<{
  node: string
  exit: string
  route: number
  times: number
  max: number | null
}>

/** Where a region stands: its node, the call it waits for, how often each bounded route was walked, and its shares. */
export type LoopStanding = Readonly<{
  node: string
  call: number | null
  walked: readonly LoopWalked[]
  shares: readonly LoopShareStanding[] | null
}>

export type LoopShareStanding =
  | 'unopened'
  | 'returned'
  | 'raised'
  | 'withdrawn'
  | (LoopStanding & Readonly<{ withdrawn: boolean }>)

function walkedOf(graph: LoopRegion, walked: LoopRegionState['walked']): LoopWalked[] {
  return Object.entries(graph.nodes).flatMap(([node, written]) =>
    loopNodeExits(written).flatMap(([exit, routes]) =>
      loopExitRoutes(routes).flatMap(({ back }, route) => {
        const times = walked[`${node}/${exit}/${String(route)}`]
        if (times === undefined) return []
        return [{ node, exit, route, times, max: back?.by === 'count' ? back.max : null }]
      }),
    ),
  )
}

function regionStanding(
  graph: LoopRegion,
  { node, walked, waiting }: LoopRegionState,
): LoopStanding {
  const map = graph.nodes[node]
  const call = waiting.for === 'call' ? waiting.call : null
  if (waiting.for !== 'shares' || map?.kind !== 'map')
    return { node, call, walked: walkedOf(graph, walked), shares: null }
  const shares = waiting.items.map((_, share): LoopShareStanding => {
    const open = waiting.open[share]
    if (open !== undefined)
      return { ...regionStanding(map.body, open.region), withdrawn: open.withdrawn }
    return waiting.ends[share]?.how ?? 'unopened'
  })
  return { node, call, walked: walkedOf(graph, walked), shares }
}

/** Where the execution stands on the graph, computed from its state alone. */
export function standing(graph: LoopGraph, state: LoopEngineState): LoopStanding {
  return regionStanding(graph, state.root)
}
