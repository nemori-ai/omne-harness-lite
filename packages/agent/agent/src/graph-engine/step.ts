import { nodePath } from './place.ts'
import {
  evaluateLoopExpression,
  loopExitRoutes,
  loopNodeExits,
  type LoopData,
  type LoopExit,
  type LoopGraph,
  type LoopMapNode,
  type LoopNode,
  type LoopRegion,
} from '@omne-harness/agent-contract'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  mapAt,
  walkedKey,
  type LoopAdvance,
  type LoopAsk,
  type LoopBudget,
  type LoopEngineCall,
  type LoopEngineState,
  type LoopFault,
  type LoopFed,
  type LoopFeedRefusal,
  type LoopPlace,
  type LoopShareEnd,
} from './state.ts'

type Region = {
  node: string
  vars: Record<string, LoopData>
  walked: Record<string, number>
  waiting: { for: 'call'; call: number } | Shares | { for: 'nothing' }
}
type Shares = {
  for: 'shares'
  items: readonly LoopData[]
  next: number
  open: Record<string, { region: Region; withdrawn: boolean }>
  ends: (LoopShareEnd | null)[]
  won: number | null
}
type Tally = {
  exits: Record<string, Record<string, Record<string, number>>>
  shares: Record<string, Record<LoopShareEnd['how'], number>>
}
type State = {
  issued: number
  withdrawals: number[]
  root: Region
  fault: LoopFault | null
  tally: Tally
}
type Run = {
  state: State
  calls: LoopEngineCall[]
  transitions: number
  readonly budget: LoopBudget
  readonly pending: Pending[]
}
type Share = Readonly<{ of: Spot; node: LoopMapNode; shares: Shares; share: number }>
type Pending =
  | Readonly<{ spot: Spot; to: string }>
  | Readonly<{ spot: Spot; node: LoopMapNode; shares: Shares }>
/** A region being walked: its state, the part of the graph it runs, what it reads from around it, whose share it is. */
type Spot = Readonly<{
  run: Run
  region: Region
  graph: LoopRegion
  around: Readonly<Record<string, LoopData>>
  within: Share | null
}>

class Faulted extends Error {
  readonly fault: LoopFault
  constructor(fault: LoopFault) {
    super(fault.reason)
    this.fault = fault
  }
}

function placeOf({ region, within }: Spot): LoopPlace {
  const shares: { map: string; share: number }[] = []
  for (let up = within; up !== null; up = up.of.within)
    shares.unshift({ map: up.of.region.node, share: up.share })
  return { shares, node: region.node }
}

const pathOf = (spot: Spot): string => nodePath(placeOf(spot))

const faulted = (spot: Spot, exit: string | null, source: string | null, reason: string) =>
  new Faulted({ kind: 'evaluation', place: placeOf(spot), exit, source, reason })

function valueOf(spot: Spot, exit: string | null, source: string, answer?: LoopData): LoopData {
  const names = { ...spot.around, ...spot.region.vars, ...(answer === undefined ? {} : { answer }) }
  const value = evaluateLoopExpression(source, names)
  if ('ok' in value) return value.ok
  throw faulted(spot, exit, source, value.failure)
}

function ask(spot: Spot, asked: LoopAsk): number {
  const { state, calls } = spot.run
  state.issued += 1
  calls.push({ call: state.issued, place: placeOf(spot), ask: asked })
  return state.issued
}

function shareSpot(of: Spot, node: LoopMapNode, shares: Shares, share: number): Spot {
  const around = { ...of.around, ...of.region.vars, item: shares.items[share]!, index: share }
  const region = shares.open[share]!.region
  return { ...of, region, graph: node.body, around, within: { of, node, shares, share } }
}

/** The regions that wait for a call, each with the number of its call, in the order calls are numbered. */
function callers(spot: Spot): (readonly [number, Spot])[] {
  const { waiting, node } = spot.region
  if (waiting.for === 'call') return [[waiting.call, spot]]
  if (waiting.for !== 'shares') return []
  const map = mapAt(spot.graph, node)
  return Object.keys(waiting.open).flatMap(share =>
    callers(shareSpot(spot, map, waiting, Number(share))),
  )
}

function activeCallers(spot: Spot): (readonly [number, Spot])[] {
  const { waiting, node } = spot.region
  if (waiting.for === 'call') return [[waiting.call, spot]]
  if (waiting.for !== 'shares') return []
  const map = mapAt(spot.graph, node)
  return Object.entries(waiting.open).flatMap(([share, entry]) =>
    entry.withdrawn ? [] : activeCallers(shareSpot(spot, map, waiting, Number(share))),
  )
}

const exitOf = (node: LoopNode, outcome: string) =>
  loopNodeExits(node).find(([name]) => name === outcome)?.[1]

function routeOf(spot: Spot, outcome: string, exit: LoopExit, answer: LoopData) {
  const taken = exit.guarded.findIndex(({ when }) => {
    const holds = valueOf(spot, outcome, when, answer)
    if (typeof holds === 'boolean') return holds
    throw faulted(spot, outcome, when, 'the condition answers neither true nor false')
  })
  const at = taken < 0 ? exit.guarded.length : taken
  return { at, route: loopExitRoutes(exit)[at]! }
}

function left(spot: Spot, outcome: string, answer: LoopData): string {
  const { region, graph } = spot
  const exit = exitOf(graph.nodes[region.node]!, outcome)!
  const { at, route } = routeOf(spot, outcome, exit, answer)
  const { to, set, back } = route
  const values = Object.entries(set).map(
    ([name, source]) => [name, valueOf(spot, outcome, source, answer)] as const,
  )
  const key = walkedKey(region.node, outcome, at)
  const times = region.walked[key] ?? 0
  const spent = back?.by === 'count' && times >= back.max ? back.exhausted : null
  if (back !== null && spent === null) region.walked[key] = times + 1
  for (const [name, value] of values) region.vars[name] = value
  const next = spent ?? to
  const taken = ((spot.run.state.tally.exits[pathOf(spot)] ??= {})[outcome] ??= {})
  taken[next] = (taken[next] ?? 0) + 1
  return next
}

function leave(spot: Spot, outcome: string, answer: LoopData): void {
  spot.run.pending.push({ spot, to: left(spot, outcome, answer) })
}

function ended({ of, node, shares, share }: Share, end: LoopShareEnd): void {
  const how = (of.run.state.tally.shares[pathOf(of)] ??= { returned: 0, raised: 0, withdrawn: 0 })
  how[end.how] += 1
  shares.ends[share] = end
  delete shares.open[share]
  if (node.join === 'first' && end.how === 'returned') {
    shares.won = share
    shares.next = shares.items.length
    for (const [index, loser] of Object.entries(shares.open)) {
      if (loser.withdrawn) continue
      loser.withdrawn = true
      for (const [call, caller] of activeCallers(shareSpot(of, node, shares, Number(index))))
        of.run.state.withdrawals.push(ask(caller, { kind: 'withdraw', of: call }))
    }
  }
  of.run.pending.push({ spot: of, node, shares })
}

function joined(spot: Spot, node: LoopMapNode, shares: Shares): void {
  const winner = shares.ends[shares.won ?? -1]
  if (winner?.how === 'returned')
    return leave(spot, 'won', { value: winner.value, index: shares.won })
  const results = shares.ends.map(end =>
    end?.how === 'returned'
      ? { ok: true, value: end.value }
      : { ok: false, reason: end?.how === 'raised' ? end.reason : null },
  )
  leave(spot, node.join === 'settle' ? 'done' : 'none', { results })
}

/** Opens one more share when the limit lets it and comes back after its walk; leaves the map once every share has ended. */
function advance(spot: Spot, node: LoopMapNode, shares: Shares): void {
  const open = Object.keys(shares.open).length
  if (shares.next >= shares.items.length || open >= (node.limit ?? Infinity)) {
    if (spot.region.waiting === shares && open === 0) joined(spot, node, shares)
    return
  }
  const share = shares.next
  shares.next += 1
  const fresh = { node: node.body.start, vars: { ...node.body.vars }, walked: {} }
  shares.open[share] = { region: { ...fresh, waiting: { for: 'nothing' } }, withdrawn: false }
  const into = { spot: shareSpot(spot, node, shares, share), to: node.body.start }
  spot.run.pending.push({ spot, node, shares }, into)
}

function arrive(spot: Spot, name: string): void {
  const { run, region, graph, within } = spot
  run.transitions += 1
  region.node = name
  region.waiting = { for: 'nothing' }
  if (run.transitions > run.budget.transitions) {
    const reason = `more than ${String(run.budget.transitions)} transitions without a call`
    throw new Faulted({
      kind: 'transitions',
      place: placeOf(spot),
      exit: null,
      source: null,
      reason,
    })
  }
  const node = graph.nodes[name]!
  const optional = (source: string | null) => (source === null ? null : valueOf(spot, null, source))
  switch (node.kind) {
    case 'call': {
      const request = Object.fromEntries(
        Object.entries(node.request).map(([field, written]) => [
          field,
          written.form === 'literal' ? written.value : valueOf(spot, null, written.source),
        ]),
      )
      const call = ask(spot, { kind: 'node', entry: node.entry, request })
      region.waiting = { for: 'call', call }
      return
    }
    case 'choice':
      return leave(spot, 'evaluated', null)
    case 'map': {
      const items = valueOf(spot, null, node.over)
      if (!Array.isArray(items)) throw faulted(spot, null, node.over, 'over does not answer a list')
      const ends = items.map(() => null)
      const shares: Shares = { for: 'shares', items, next: 0, open: {}, ends, won: null }
      region.waiting = shares
      return advance(spot, node, shares)
    }
    case 'return':
      return ended(within!, { how: 'returned', value: optional(node.value) })
    case 'raise':
      return ended(within!, { how: 'raised', reason: optional(node.reason) })
  }
}

function runOf(graph: LoopGraph, before: LoopEngineState, budget: LoopBudget): Spot {
  const state = structuredClone(before) as State
  const run: Run = { state, calls: [], transitions: 0, budget, pending: [] }
  return { run, region: state.root, graph, around: {}, within: null }
}

/** Walks until every region waits: what is pending (arrive at a node, go on with a map) is worked off in a loop, the last put first, so a walk goes no deeper however far it goes. A fault leaves the state as it was before, marked failed, and asks nothing. */
function walked({ run }: Spot, before: LoopEngineState, walk: () => void): LoopAdvance {
  try {
    walk()
    for (let next = run.pending.pop(); next !== undefined; next = run.pending.pop())
      if ('to' in next) arrive(next.spot, next.to)
      else advance(next.spot, next.node, next.shares)
    return { state: run.state, calls: run.calls, transitions: run.transitions }
  } catch (error) {
    if (!(error instanceof Faulted)) throw error
    return { state: { ...before, fault: error.fault }, calls: [], transitions: run.transitions }
  }
}

/** The state an execution of the graph begins in, and the calls it begins with. */
export function start(graph: LoopGraph, budget: LoopBudget): LoopAdvance {
  const root = {
    node: graph.start,
    vars: graph.vars,
    walked: {},
    waiting: { for: 'nothing' },
  } as const
  const before = { issued: 0, withdrawals: [], root, fault: null, tally: { exits: {}, shares: {} } }
  const top = runOf(graph, before, budget)
  return walked(top, before, () => void top.run.pending.push({ spot: top, to: graph.start }))
}

function withdrawnAbove(spot: Spot): Share | null {
  let lost: Share | null = null
  for (let up = spot.within; up !== null; up = up.of.within)
    if (up.shares.open[up.share]!.withdrawn) lost = up
  return lost
}

function drained(spot: Spot, lost: Share): void {
  spot.region.waiting = { for: 'nothing' }
  const left = callers(shareSpot(lost.of, lost.node, lost.shares, lost.share))
  if (left.length === 0) ended(lost, { how: 'withdrawn' })
}

function fedTo(top: Spot, fed: LoopFed): (() => void) | LoopFeedRefusal {
  const { withdrawals } = top.run.state
  if (withdrawals.includes(fed.call))
    return () => void withdrawals.splice(withdrawals.indexOf(fed.call), 1)
  const spot = callers(top).find(([call]) => call === fed.call)?.[1]
  if (spot === undefined)
    return { code: 'not-waiting', reason: `call ${String(fed.call)} is not waited for` }
  const lost = withdrawnAbove(spot)
  if (lost !== null) return () => drained(spot, lost)
  const { node } = spot.region
  if (exitOf(spot.graph.nodes[node]!, fed.outcome) === undefined)
    return { code: 'no-such-outcome', reason: `${node} has no outcome "${fed.outcome}"` }
  return () => leave(spot, fed.outcome, fed.data)
}

/** The state after one more answer is fed, and the calls that follow from it; a refusal leaves the state as it was. */
export function step(
  graph: LoopGraph,
  state: LoopEngineState,
  fed: LoopFed,
  budget: LoopBudget,
): Outcome<LoopAdvance, LoopFeedRefusal> {
  if (state.fault !== null)
    return fail({ code: 'failed', reason: `the execution has failed: ${state.fault.reason}` })
  const top = runOf(graph, state, budget)
  const walk = fedTo(top, fed)
  return typeof walk === 'function' ? succeed(walked(top, state, walk)) : fail(walk)
}
