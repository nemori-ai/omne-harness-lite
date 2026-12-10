import type { LoopData } from './loop-record.ts'

/** How many times a route that closes a cycle may be walked: the budget of calls bounds it, or a count does. */
export type LoopBound =
  | Readonly<{ by: 'budget' }>
  | Readonly<{ by: 'count'; max: number; exhausted: string }>

export type LoopRoute = Readonly<{
  to: string
  set: Readonly<Record<string, string>>
  back: LoopBound | null
}>

/** Where an outcome leads: the first guarded route whose condition holds, otherwise the route for the rest. */
export type LoopExit = Readonly<{
  guarded: readonly (LoopRoute & Readonly<{ when: string }>)[]
  otherwise: LoopRoute
}>

export type LoopField =
  | Readonly<{ form: 'expression'; source: string }>
  | Readonly<{ form: 'literal'; value: LoopData }>

export type LoopCallNode = Readonly<{
  kind: 'call'
  entry: string
  request: Readonly<Record<string, LoopField>>
  exits: Readonly<Record<string, LoopExit>>
  /** The outcome whose exit it leaves by, without a call, when nobody can be waited for: it waits for a person. */
  unattended: string | null
}>

export type LoopChoiceNode = Readonly<{ kind: 'choice'; evaluated: LoopExit }>

export type LoopMapNode = Readonly<{
  kind: 'map'
  over: string
  limit: number | null
  body: LoopRegion
}> &
  (
    | Readonly<{ join: 'settle'; done: LoopExit }>
    | Readonly<{ join: 'first'; won: LoopExit; none: LoopExit }>
  )

export type LoopReturnNode = Readonly<{ kind: 'return'; value: string | null }>
export type LoopRaiseNode = Readonly<{ kind: 'raise'; reason: string | null }>

export type LoopNode = LoopCallNode | LoopChoiceNode | LoopMapNode | LoopReturnNode | LoopRaiseNode

export type LoopRegion = Readonly<{
  start: string
  vars: Readonly<Record<string, LoopData>>
  nodes: Readonly<Record<string, LoopNode>>
}>

declare const checked: unique symbol
/** A region that passed the check: every outcome of every node in it has somewhere to go. */
export type LoopGraph = LoopRegion & Readonly<{ [checked]: true }>

export type LoopGraphProblemCode =
  | 'malformed'
  | 'unknown-start'
  | 'invalid-name'
  | 'unknown-kind'
  | 'misplaced-kind'
  | 'unknown-field'
  | 'missing-field'
  | 'invalid-field'
  | 'missing-exit'
  | 'extra-exit'
  | 'invalid-table'
  | 'invalid-bound'
  | 'unknown-target'
  | 'unknown-variable'
  | 'invalid-expression'
  | 'unbounded-cycle'
  | 'unreachable'

export type LoopGraphProblem = Readonly<{
  code: LoopGraphProblemCode
  path: readonly string[]
  node: string | null
  exit: string | null
  reason: string
}>

export function loopNodeExits(node: LoopNode): readonly (readonly [string, LoopExit])[] {
  switch (node.kind) {
    case 'call':
      return Object.entries(node.exits)
    case 'choice':
      return [['evaluated', node.evaluated]]
    case 'map':
      return node.join === 'settle'
        ? [['done', node.done]]
        : [
            ['won', node.won],
            ['none', node.none],
          ]
    case 'return':
    case 'raise':
      return []
  }
}

export function loopExitRoutes(exit: LoopExit): readonly LoopRoute[] {
  return [...exit.guarded, exit.otherwise]
}

export type LoopWay = Readonly<{ outcome: string; to: string; bound: boolean }>

/** Every way out of a node: where each route goes, and where its bound goes once used up. */
export function loopNodeWays(node: LoopNode): readonly LoopWay[] {
  return loopNodeExits(node).flatMap(([outcome, exit]) =>
    loopExitRoutes(exit).flatMap(({ to, back }) => [
      { outcome, to, bound: back !== null },
      ...(back?.by === 'count' ? [{ outcome, to: back.exhausted, bound: false }] : []),
    ]),
  )
}

export function loopCalls(region: LoopRegion): [name: string, node: LoopCallNode][] {
  return Object.entries(region.nodes).flatMap(([name, node]) =>
    node.kind === 'call'
      ? [[name, node] satisfies [string, LoopCallNode]]
      : node.kind === 'map'
        ? loopCalls(node.body)
        : [],
  )
}

export function loopRegionReach({ start, nodes }: LoopRegion): ReadonlySet<string> {
  const seen = new Set<string>()
  const walk = (name: string): void => {
    const node = nodes[name]
    if (seen.has(name) || node === undefined) return
    seen.add(name)
    for (const { to } of loopNodeWays(node)) walk(to)
  }
  walk(start)
  return seen
}

function boundData(back: LoopBound): LoopData {
  return back.by === 'budget' ? 'budget' : { max: back.max, exhausted: back.exhausted }
}

function routeData({ to, set, back }: LoopRoute): { [key: string]: LoopData } {
  return back === null ? { to, set } : { to, set, back: boundData(back) }
}

function exitData({ guarded, otherwise }: LoopExit): LoopData {
  return [
    ...guarded.map(route => ({ when: route.when, ...routeData(route) })),
    routeData(otherwise),
  ]
}

const fieldData = (field: LoopField): LoopData =>
  field.form === 'literal' ? field.value : field.source

function nodeData(node: LoopNode): LoopData {
  const exits = Object.fromEntries(
    loopNodeExits(node).map(([outcome, exit]) => [outcome, exitData(exit)]),
  )
  switch (node.kind) {
    case 'call': {
      const fields = Object.entries(node.request).map(([name, field]) => [name, fieldData(field)])
      return { kind: node.entry, ...Object.fromEntries(fields), exits }
    }
    case 'choice':
      return { kind: 'choice', exits }
    case 'map': {
      const { over, join, limit, body } = node
      return { kind: 'map', over, join, limit, body: loopGraphData(body), exits }
    }
    case 'return':
    case 'raise':
      return node
  }
}

/** The region as the data that writes it: checked against the same catalog, it reads as the same region. */
export function loopGraphData({ start, vars, nodes }: LoopRegion): LoopData {
  return {
    start,
    vars,
    nodes: Object.fromEntries(Object.entries(nodes).map(([name, node]) => [name, nodeData(node)])),
  }
}
