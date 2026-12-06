import {
  loopExitRoutes,
  loopNodeExits,
  type LoopExitCount,
  type LoopFinalStanding,
  type LoopGraph,
  type LoopRegion,
  type LoopShareCount,
  type LoopStopCount,
} from '@omne-harness/agent-contract'
import { mapAt, type LoopEngineState, type LoopRegionState } from './state.ts'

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

/** Where the execution ended on the graph: every exit of every node in the graph's order, a map's body after it, and the count of each; how the shares of each map ended; the calls it still waited for. */
export function finalStanding(
  graph: LoopGraph,
  { tally, root }: LoopEngineState,
): LoopFinalStanding {
  const exits: LoopExitCount[] = []
  const shares: LoopShareCount[] = []
  const counted = (region: LoopRegion, path: string): void => {
    for (const [name, node] of Object.entries(region.nodes)) {
      const at = `${path}${name}`
      for (const [exit] of loopNodeExits(node))
        exits.push({ node: at, exit, times: tally.exits[at]?.[exit] ?? 0 })
      if (node.kind !== 'map') continue
      const ends = tally.shares[at] ?? { returned: 0, raised: 0, withdrawn: 0 }
      shares.push({ node: at, ...ends })
      counted(node.body, `${at}/`)
    }
  }
  counted(graph, '')
  return { exits, shares, stopped: stoppedIn(graph, root, '') }
}

/** Where the execution stands on the graph, computed from its state alone. */
export function standing(graph: LoopGraph, state: LoopEngineState): LoopStanding {
  return regionStanding(graph, state.root)
}
