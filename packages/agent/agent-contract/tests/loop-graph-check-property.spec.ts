import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { loopExitRoutes, loopNodeExits, type LoopRegion } from '@omne-harness/agent-contract'
import { outcomesOf, regionArb, regionsOf, type Raw } from './loop-graph-arbitrary.ts'
import { graphOf, problemsOf } from './loop-graph-samples.ts'

const RUNS = { seed: 20261203, numRuns: 300 }

const rawRegionsOf = (raw: Raw): Raw[] => [
  raw,
  ...Object.values<Raw>(raw['nodes']).flatMap(node =>
    node['kind'] === 'map' ? rawRegionsOf(node['body']) : [],
  ),
]

// Whether the routes without a bound close a cycle, by peeling off the nodes nothing unbounded leads to.
function closesUnboundedCycle({ nodes }: LoopRegion): boolean {
  const ways = Object.entries(nodes).flatMap(([from, node]) =>
    loopNodeExits(node).flatMap(([, exit]) =>
      loopExitRoutes(exit).flatMap(({ to, back }) => [
        ...(back === null ? [[from, to] as const] : []),
        ...(back?.by === 'count' ? [[from, back.exhausted] as const] : []),
      ]),
    ),
  )
  let left = Object.keys(nodes)
  for (;;) {
    const entered = new Set(ways.filter(([from]) => left.includes(from)).map(([, to]) => to))
    const next = left.filter(name => entered.has(name))
    if (next.length === left.length) return left.length > 0
    left = next
  }
}

describe('what holds of every graph that passes the check', () => {
  it('has, in every region, an exit for each outcome of each node and no other', () => {
    fc.assert(
      fc.property(regionArb(), raw => {
        const regions = regionsOf(graphOf(raw))
        rawRegionsOf(raw).forEach((written, at) => {
          for (const [name, node] of Object.entries<Raw>(written['nodes'])) {
            const exits = loopNodeExits(regions[at]!.nodes[name]!).map(([outcome]) => outcome)
            const expected = node['exits'] === undefined ? [] : outcomesOf(node)
            expect([...exits].sort()).toEqual([...expected].sort())
          }
        })
      }),
      RUNS,
    )
  })

  it('has every route go to a node of its region, and no cycle of routes without a bound', () => {
    fc.assert(
      fc.property(regionArb(), raw => {
        for (const region of regionsOf(graphOf(raw))) {
          const targets = Object.values(region.nodes).flatMap(node =>
            loopNodeExits(node).flatMap(([, exit]) =>
              loopExitRoutes(exit).flatMap(({ to, back }) => [
                to,
                ...(back?.by === 'count' ? [back.exhausted] : []),
              ]),
            ),
          )
          expect(targets.filter(to => !(to in region.nodes))).toEqual([])
          expect(closesUnboundedCycle(region)).toBe(false)
        }
      }),
      RUNS,
    )
  })
})

type Break = Readonly<{ code: string; apply: (raw: Raw, pick: number) => boolean }>
const routesOf = (exit: unknown): Raw[] => (Array.isArray(exit) ? exit : [exit]) as Raw[]
const named = (raw: Raw) =>
  Object.entries<Raw>(raw['nodes']).filter(([, node]) => node['exits'] !== undefined)
const routed = (raw: Raw) =>
  named(raw).flatMap(([name, node]) =>
    Object.values(node['exits']).flatMap(exit => routesOf(exit).map(route => ({ name, route }))),
  )
const picked = <T>(items: readonly T[], pick: number, change: (item: T) => void): boolean => {
  const item = items[pick % Math.max(items.length, 1)]
  if (item !== undefined) change(item)
  return item !== undefined
}

const BREAKS: readonly Break[] = [
  {
    code: 'missing-exit',
    apply: (raw, pick) =>
      picked(named(raw), pick, ([, node]) => delete node['exits'][Object.keys(node['exits'])[0]!]),
  },
  {
    code: 'extra-exit',
    apply: (raw, pick) =>
      picked(named(raw), pick, ([, node]) => (node['exits']['surprised'] = { to: 'end' })),
  },
  {
    code: 'unknown-kind',
    apply: (raw, pick) => picked(named(raw), pick, ([, node]) => (node['kind'] = 'teleport')),
  },
  {
    code: 'unknown-target',
    apply: (raw, pick) => picked(routed(raw), pick, ({ route }) => (route['to'] = 'nowhere')),
  },
  {
    code: 'unbounded-cycle',
    apply: (raw, pick) =>
      picked(
        routed(raw).filter(({ name, route }) => route['to'] === name),
        pick,
        ({ route }) => delete route['back'],
      ),
  },
  {
    code: 'unbounded-cycle',
    apply: (raw, pick) =>
      picked(
        routed(raw).filter(({ route }) => typeof route['back'] === 'object'),
        pick,
        ({ name, route }) => (route['back']['exhausted'] = name),
      ),
  },
  {
    code: 'unreachable',
    apply: raw => ((raw['nodes']['spare'] = { kind: 'fail', reason: "'r'" }), true),
  },
]

describe('what the check refuses of a graph broken in one place', () => {
  it.each(BREAKS.map((each, at) => [each.code, at] as const))(
    'answers %s for break %i',
    (code, at) => {
      let applied = 0
      fc.assert(
        fc.property(regionArb(), fc.nat(), (raw, pick) => {
          const broken = structuredClone(raw)
          fc.pre(BREAKS[at]!.apply(broken, pick))
          applied += 1
          expect(problemsOf(broken).map(problem => problem.code)).toContain(code)
        }),
        RUNS,
      )
      expect(applied).toBeGreaterThan(100)
    },
  )
})
