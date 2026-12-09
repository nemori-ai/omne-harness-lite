import {
  loopNodeExits,
  type LoopData,
  type LoopGraph,
  type LoopRegion,
  type LoopRegionStanding,
} from '@omne-harness/agent-contract'
import {
  standing,
  start,
  step,
  type LoopAdvance,
  type LoopEngineCall,
  type LoopEngineState,
  type LoopFed,
} from '../../src/graph-engine/index.ts'

export const BUDGET = { transitions: 400 }

/** The outcomes a waiting call may be answered with, read off the graph at the place it was asked from. */
export function outcomesOf(graph: LoopGraph, { place, ask }: LoopEngineCall): string[] {
  if (ask.kind === 'withdraw') return ['withdrawn']
  let region: LoopRegion = graph
  for (const { map } of place.shares) {
    const node = region.nodes[map]
    if (node?.kind !== 'map') throw new Error(`${map} is no map`)
    region = node.body
  }
  return loopNodeExits(region.nodes[place.node]!).map(([outcome]) => outcome)
}

export type Trace = Readonly<{
  state: LoopEngineState
  calls: readonly LoopEngineCall[]
  fed: readonly LoopFed[]
  waiting: readonly number[]
}>

export const begin = (graph: LoopGraph): Trace => {
  const { state, calls } = start(graph, BUDGET)
  return { state, calls, fed: [], waiting: calls.map(({ call }) => call) }
}

/** The trace after one more answer; throws when the engine refuses it. */
export function feed(
  graph: LoopGraph,
  trace: Trace,
  fed: LoopFed,
  from: LoopEngineState = trace.state,
): Trace {
  const next = step(graph, from, fed, BUDGET)
  if (!('ok' in next)) throw new Error(`refused ${JSON.stringify(fed)}: ${next.failure.reason}`)
  return follow(trace, fed, next.ok)
}

const follow = (trace: Trace, fed: LoopFed, { state, calls }: LoopAdvance): Trace => ({
  state,
  calls: [...trace.calls, ...calls],
  fed: [...trace.fed, fed],
  waiting: [...trace.waiting.filter(call => call !== fed.call), ...calls.map(({ call }) => call)],
})

/** One legal answer chosen by the pick, or nothing when no waiting call can be answered or the execution failed. */
export function answerOf(
  graph: LoopGraph,
  trace: Trace,
  pick: number,
  data: LoopData,
): LoopFed | null {
  if (trace.state.fault !== null) return null
  const open = trace.waiting.flatMap(call => {
    const outcomes = outcomesOf(graph, trace.calls[call - 1]!)
    return outcomes.map(outcome => ({ call, outcome, data }))
  })
  return open[pick % Math.max(open.length, 1)] ?? null
}

/** Every trace of a run that answers by the picks until nothing can be answered. */
export function run(graph: LoopGraph, picks: readonly number[]): Trace[] {
  const traces = [begin(graph)]
  for (const pick of picks) {
    const last = traces.at(-1)!
    const fed = answerOf(graph, last, pick, { n: pick % 5 })
    if (fed === null) break
    traces.push(feed(graph, last, fed))
  }
  return traces
}

/** Every region a standing shows, the top one first. */
export function standings(top: LoopRegionStanding): LoopRegionStanding[] {
  return [
    top,
    ...(top.shares ?? []).flatMap(share => (typeof share === 'string' ? [] : standings(share))),
  ]
}

export const standingOf = (graph: LoopGraph, { state }: Trace) => standing(graph, state)
