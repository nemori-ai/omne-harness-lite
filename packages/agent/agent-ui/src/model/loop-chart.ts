import type { LineLink, LineRegion } from '@omne-harness/ui-kit'

export type LoopStep = Readonly<{ node: string; exit: string; to: string }>
export type LoopBead = Readonly<{ point: string; name: string }>
/** A line between two stops; it was walked when one of its arrivals was: the last step of a way that reaches its end. */
export type ChartLine = Readonly<{
  from: string
  to: string
  back: boolean
  arrivals: readonly LoopStep[]
  beads: readonly LoopBead[]
}>
export type EndKind = 'fail' | 'raise' | 'return'
export type ChartEnd = Readonly<{ kind: EndKind; arrival: LoopStep; vetoed: boolean }>
export type ChartStop = Readonly<{
  id: string
  kind: string
  person: boolean
  ends: readonly ChartEnd[]
  body: Chart | null
}>
/** A loop graph read for drawing: its stops, the lines between them, and what each line is made of. */
export type Chart = Readonly<{
  start: string
  stops: readonly ChartStop[]
  lines: readonly ChartLine[]
}>

type Plain = Readonly<Record<string, unknown>>
type Route = Readonly<{ to: string; back: boolean }>
type Exit = readonly [exit: string, routes: readonly Route[]]
type Node = Readonly<{
  kind: string
  exits: readonly Exit[]
  point: string | null
  wait: boolean
  body: unknown
}>
type Graph = Readonly<{ start: string; nodes: ReadonlyMap<string, Node> }>
type Trail = Readonly<{
  arrival: LoopStep
  back: boolean
  beads: readonly LoopBead[]
  vetoed: boolean
}>
type Joined = { from: string; to: string; back: boolean; arrivals: LoopStep[]; beads: LoopBead[] }

const ENDS: ReadonlySet<string> = new Set<EndKind>(['fail', 'raise', 'return'])
const isEnd = (kind: string): kind is EndKind => ENDS.has(kind)
const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function routesOf(exit: unknown): Route[] | null {
  const routes: Route[] = []
  for (const route of Array.isArray(exit) ? exit : [exit]) {
    if (!isPlain(route) || typeof route['to'] !== 'string') return null
    routes.push({ to: route['to'], back: route['back'] !== undefined })
    const bound = route['back']
    if (isPlain(bound) && typeof bound['exhausted'] === 'string')
      routes.push({ to: bound['exhausted'], back: false })
  }
  return routes
}

function nodeOf(value: unknown): Node | null {
  if (!isPlain(value) || typeof value['kind'] !== 'string') return null
  const written = value['exits'] ?? {}
  if (!isPlain(written)) return null
  const exits: Exit[] = []
  for (const [exit, routes] of Object.entries(written)) {
    const read = routesOf(routes)
    if (read === null) return null
    exits.push([exit, read])
  }
  const point = typeof value['point'] === 'string' ? value['point'] : null
  return { kind: value['kind'], exits, point, wait: value['wait'] === true, body: value['body'] }
}

function graphOf(value: unknown): Graph | null {
  if (!isPlain(value) || typeof value['start'] !== 'string' || !isPlain(value['nodes'])) return null
  const nodes = new Map<string, Node>()
  for (const [id, written] of Object.entries(value['nodes'])) {
    const node = nodeOf(written)
    if (node === null) return null
    nodes.set(id, node)
  }
  return { start: value['start'], nodes }
}

/** Where a way leads past the points on it: each point passed a bead, a veto an end of its own. */
function* trails(
  nodes: Graph['nodes'],
  step: LoopStep,
  back: boolean,
  beads: readonly LoopBead[],
  seen: ReadonlySet<string>,
): Generator<Trail> {
  const at = nodes.get(step.to)
  if (at?.kind !== 'extend' || seen.has(step.to)) {
    yield { arrival: step, back, beads, vetoed: seen.size > 0 && step.exit === 'vetoed' }
    return
  }
  const passed = new Set([...seen, step.to])
  const bead = { point: step.to, name: at.point ?? step.to }
  for (const [exit, routes] of at.exits)
    for (const route of routes)
      yield* trails(
        nodes,
        { node: step.to, exit, to: route.to },
        back || route.back,
        exit === 'passed' ? [...beads, bead] : beads,
        passed,
      )
}

function* waysOut(nodes: Graph['nodes'], id: string, node: Node): Generator<Trail> {
  for (const [exit, routes] of node.exits)
    for (const route of routes)
      yield* trails(nodes, { node: id, exit, to: route.to }, route.back, [], new Set())
}

function join(lines: Map<string, Joined>, from: string, { arrival, back, beads }: Trail): void {
  const key = `${from}\u0000${arrival.to}\u0000${back}`
  const line = lines.get(key) ?? { from, to: arrival.to, back, arrivals: [], beads: [] }
  line.arrivals.push(arrival)
  for (const bead of beads)
    if (!line.beads.some(held => held.point === bead.point)) line.beads.push(bead)
  lines.set(key, line)
}

function stopOf(
  graph: Graph,
  id: string,
  node: Node,
  lines: Map<string, Joined>,
): ChartStop | null {
  const body = node.kind === 'map' ? chartOf(node.body) : null
  if (node.kind === 'map' && body === null) return null
  const ends: ChartEnd[] = []
  for (const trail of waysOut(graph.nodes, id, node)) {
    const landing = graph.nodes.get(trail.arrival.to)
    if (landing === undefined) return null
    if (isEnd(landing.kind))
      ends.push({ kind: landing.kind, arrival: trail.arrival, vetoed: trail.vetoed })
    else join(lines, id, trail)
  }
  return { id, kind: node.kind, person: node.kind === 'take' && node.wait, ends, body }
}

/** The graph a protocol gives, read for drawing; null when it is not a graph the check would pass. */
export function chartOf(value: unknown): Chart | null {
  const graph = graphOf(value)
  if (graph === null) return null
  const stops: ChartStop[] = []
  const lines = new Map<string, Joined>()
  for (const [id, node] of graph.nodes) {
    if (node.kind === 'extend' || isEnd(node.kind)) continue
    const stop = stopOf(graph, id, node, lines)
    if (stop === null) return null
    stops.push(stop)
  }
  if (!stops.some(stop => stop.id === graph.start)) return null
  return { start: graph.start, stops, lines: [...lines.values()] }
}

/** The region the line map lays out: the stops, the bodies inside them, the lines forward and back. */
export function regionOf(chart: Chart): LineRegion {
  return {
    start: chart.start,
    stops: chart.stops.map(stop => ({
      id: stop.id,
      body: stop.body === null ? null : regionOf(stop.body),
    })),
    links: chart.lines.map(({ from, to, back }): LineLink => ({ from, to, back })),
  }
}
