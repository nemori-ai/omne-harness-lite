import {
  loopExitRoutes,
  loopNodeExits,
  type LoopExit,
  type LoopExitCount,
  type LoopFinalStanding,
  type LoopGraph,
  type LoopRegion,
  type LoopRegionStanding,
  type LoopShareCount,
  type LoopShareStanding,
  type LoopStopCount,
  type LoopWalked,
} from '@omne-harness/agent-contract'
import { mapAt, type LoopEngineState, type LoopRegionState } from './state.ts'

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
): LoopRegionStanding {
  const call = waiting.for === 'call' ? waiting.call : null
  if (waiting.for !== 'shares') return { node, call, walked: walkedOf(graph, walked), shares: null }
  const map = mapAt(graph, node)
  const shares = waiting.items.map((_, share): LoopShareStanding => {
    const open = waiting.open[share]
    if (open !== undefined)
      return { ...regionStanding(map.body, open.region), withdrawn: open.withdrawn }
    return waiting.ends[share]?.how ?? 'unopened'
  })
  return { node, call, walked: walkedOf(graph, walked), shares }
}

// A region at an end waits for the end it asked for, not for work.
const ENDS: ReadonlySet<string> = new Set(['finish', 'fail'])

function stoppedIn(graph: LoopRegion, { node, waiting }: LoopRegionState, path: string) {
  const at = `${path}${node}`
  if (waiting.for === 'call') {
    const written = graph.nodes[node]
    return written?.kind === 'call' && ENDS.has(written.entry) ? [] : [{ node: at, times: 1 }]
  }
  if (waiting.for !== 'shares') return []
  const { body } = mapAt(graph, node)
  const counts = new Map<string, number>()
  for (const share of Object.values(waiting.open))
    for (const inner of stoppedIn(body, share.region, `${at}/`))
      counts.set(inner.node, (counts.get(inner.node) ?? 0) + inner.times)
  return [...counts].map(([name, times]): LoopStopCount => ({ node: name, times }))
}

const targetsOf = (exit: LoopExit): string[] => [
  ...new Set(
    loopExitRoutes(exit).flatMap(({ to, back }) =>
      back?.by === 'count' ? [to, back.exhausted] : [to],
    ),
  ),
]

/** How often each exit of each node led to each node it may lead to, in the graph's order, a map's body after it. */
export function exitCounts(graph: LoopGraph, { tally }: LoopEngineState): LoopExitCount[] {
  const counted = (region: LoopRegion, path: string): LoopExitCount[] =>
    Object.entries(region.nodes).flatMap(([name, node]) => {
      const at = `${path}${name}`
      const own = loopNodeExits(node).flatMap(([exit, routes]) =>
        targetsOf(routes).map(to => ({
          node: at,
          exit,
          to,
          times: tally.exits[at]?.[exit]?.[to] ?? 0,
        })),
      )
      return node.kind === 'map' ? [...own, ...counted(node.body, `${at}/`)] : own
    })
  return counted(graph, '')
}

function shareCounts(
  region: LoopRegion,
  tally: LoopEngineState['tally'],
  path: string,
): LoopShareCount[] {
  return Object.entries(region.nodes).flatMap(([name, node]) => {
    if (node.kind !== 'map') return []
    const at = `${path}${name}`
    const ends = tally.shares[at] ?? { returned: 0, raised: 0, withdrawn: 0 }
    return [{ node: at, ...ends }, ...shareCounts(node.body, tally, `${at}/`)]
  })
}

/** Where the execution ended on the graph: how often each exit led to each node; how the shares of each map ended; the calls it still waited for. */
export function finalStanding(graph: LoopGraph, state: LoopEngineState): LoopFinalStanding {
  return {
    exits: exitCounts(graph, state),
    shares: shareCounts(graph, state.tally, ''),
    stopped: stoppedIn(graph, state.root, ''),
  }
}

/** Where the execution stands on the graph, computed from its state alone. */
export function standing(graph: LoopGraph, state: LoopEngineState): LoopRegionStanding {
  return regionStanding(graph, state.root)
}
