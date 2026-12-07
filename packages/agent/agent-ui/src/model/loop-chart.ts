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
type Route = Readonly<{ to: string; back: unknown }>

const ENDS: ReadonlySet<string> = new Set<EndKind>(['fail', 'raise', 'return'])
const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function routesOf(exit: unknown): Route[] | null {
  const written = Array.isArray(exit) ? exit : [exit]
  const routes = written.map(route =>
    isPlain(route) && typeof route['to'] === 'string'
      ? { to: route['to'], back: route['back'] }
      : null,
  )
  return routes.every(route => route !== null) ? routes : null
}

function exitsOf(node: Plain): [string, Route[]][] | null {
  const exits = node['exits'] ?? {}
  if (!isPlain(exits)) return null
  const read = Object.entries(exits).map(([outcome, exit]) => [outcome, routesOf(exit)] as const)
  return read.every(([, routes]) => routes !== null) ? (read as [string, Route[]][]) : null
}

const exhaustedOf = (back: unknown): string | null =>
  isPlain(back) && typeof back['exhausted'] === 'string' ? back['exhausted'] : null

type Trail = Readonly<{
  to: string
  back: boolean
  arrival: LoopStep
  beads: LoopBead[]
  vetoed: boolean
}>

/** Where a route leads past the points on it: each point a bead, its way on followed, its veto an end of its own. */
function followed(nodes: Plain, first: LoopStep, back: boolean): Trail[] {
  const trails: Trail[] = []
  const walk = (
    step: LoopStep,
    beads: LoopBead[],
    backward: boolean,
    seen: ReadonlySet<string>,
  ): void => {
    const at = nodes[step.to]
    if (!isPlain(at) || at['kind'] !== 'extend' || seen.has(step.to)) {
      trails.push({
        to: step.to,
        back: backward,
        arrival: step,
        beads,
        vetoed: seen.size > 0 && step.exit === 'vetoed',
      })
      return
    }
    const bead = { point: step.to, name: typeof at['point'] === 'string' ? at['point'] : step.to }
    const passed = exitsOf(at) ?? []
    for (const [exit, routes] of passed)
      for (const route of routes)
        walk(
          { node: step.to, exit, to: route.to },
          exit === 'passed' ? [...beads, bead] : beads,
          backward || route.back !== undefined,
          new Set([...seen, step.to]),
        )
  }
  walk(first, [], back, new Set())
  return trails
}

/** The graph a protocol gives, read for drawing; null when it is not a graph the check would pass. */
export function chartOf(graph: unknown): Chart | null {
  if (!isPlain(graph) || typeof graph['start'] !== 'string' || !isPlain(graph['nodes'])) return null
  const nodes = graph['nodes']
  const stops: ChartStop[] = []
  const lines = new Map<
    string,
    { from: string; to: string; back: boolean; arrivals: LoopStep[]; beads: LoopBead[] }
  >()
  for (const [id, node] of Object.entries(nodes)) {
    if (!isPlain(node) || typeof node['kind'] !== 'string') return null
    const kind = node['kind']
    if (kind === 'extend' || ENDS.has(kind)) continue
    const exits = exitsOf(node)
    if (exits === null) return null
    const body = kind === 'map' ? chartOf(node['body']) : null
    if (kind === 'map' && body === null) return null
    const ends: ChartEnd[] = []
    for (const [exit, routes] of exits)
      for (const route of routes) {
        const targets = [{ to: route.to, back: route.back !== undefined }]
        const exhausted = exhaustedOf(route.back)
        if (exhausted !== null) targets.push({ to: exhausted, back: false })
        for (const target of targets)
          for (const trail of followed(nodes, { node: id, exit, to: target.to }, target.back)) {
            const end = nodes[trail.to]
            const endKind = isPlain(end) ? end['kind'] : undefined
            if (typeof endKind === 'string' && ENDS.has(endKind)) {
              ends.push({ kind: endKind as EndKind, arrival: trail.arrival, vetoed: trail.vetoed })
              continue
            }
            if (!isPlain(end)) return null
            const key = `${id}\u0000${trail.to}\u0000${trail.back}`
            const line = lines.get(key) ?? {
              from: id,
              to: trail.to,
              back: trail.back,
              arrivals: [],
              beads: [],
            }
            line.arrivals.push(trail.arrival)
            for (const bead of trail.beads)
              if (!line.beads.some(held => held.point === bead.point)) line.beads.push(bead)
            lines.set(key, line)
          }
      }
    stops.push({ id, kind, person: kind === 'take' && node['wait'] === true, ends, body })
  }
  if (!stops.some(stop => stop.id === graph['start'])) return null
  return { start: graph['start'], stops, lines: [...lines.values()] }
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
