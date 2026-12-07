import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { LoopExitCount, LoopRegion } from '@omne-harness/agent-contract'
import {
  exitCounts,
  step,
  type LoopEngineState,
  type LoopRegionState,
} from '../../src/graph-engine/index.ts'
import { mapAt } from '../../src/graph-engine/state.ts'
import { picksArb, regionArb } from './arbitrary.ts'
import { graphOf } from './representative.ts'
import { begin, BUDGET, feed, run, standingOf, standings, type Trace } from './support.ts'

const RUNS = { seed: 20261203, numRuns: 300 }
const graphs = regionArb().map(graphOf)

/** The regions that stand off their start with no counted way into the node they stand on. */
function unentered(
  graph: LoopRegion,
  region: LoopRegionState,
  path: string,
  counts: readonly LoopExitCount[],
): string[] {
  const at = `${path}${region.node}`
  const inside = ({ node }: LoopExitCount) =>
    node.startsWith(path) && !node.slice(path.length).includes('/')
  const entered =
    region.node === graph.start ||
    counts.some(count => inside(count) && count.to === region.node && count.times > 0)
  const own = entered ? [] : [at]
  if (region.waiting.for !== 'shares') return own
  const { body } = mapAt(graph, region.node)
  return [
    ...own,
    ...Object.values(region.waiting.open).flatMap(({ region: share }) =>
      unentered(body, share, `${at}/`, counts),
    ),
  ]
}

describe('the engine on any graph the check accepts', () => {
  it('takes every answer a waiting call may be given, and waits for some call until it fails', () => {
    fc.assert(
      fc.property(graphs, picksArb, (graph, picks) => {
        for (const trace of run(graph, picks)) {
          if (trace.state.fault !== null) continue
          const waited = standings(standingOf(graph, trace)).flatMap(({ call }) =>
            call === null ? [] : [call],
          )
          const withdrawals = trace.calls
            .filter(({ ask }) => ask.kind === 'withdraw')
            .map(({ call }) => call)
          expect([...waited].sort()).toEqual(
            trace.waiting.filter(call => !withdrawals.includes(call)).sort(),
          )
          expect(trace.waiting.length).toBeGreaterThan(0)
        }
      }),
      RUNS,
    )
  })

  it('counts a way into every node a region stands on but its start, so the path walked reaches where it stands (C406)', () => {
    fc.assert(
      fc.property(graphs, picksArb, (graph, picks) => {
        for (const trace of run(graph, picks))
          if (trace.state.fault === null)
            expect(unentered(graph, trace.state.root, '', exitCounts(graph, trace.state))).toEqual(
              [],
            )
      }),
      RUNS,
    )
  })

  it('negative control: counts that missed every way tell some run standing off its start', () => {
    const off = fc
      .sample(fc.tuple(graphs, picksArb), RUNS)
      .flatMap(([graph, picks]) => run(graph, picks).map(trace => ({ graph, trace })))
      .filter(({ graph, trace }) => {
        const none = exitCounts(graph, trace.state).map(count => ({ ...count, times: 0 }))
        return unentered(graph, trace.state.root, '', none).length > 0
      })
    expect(off.length).toBeGreaterThan(100)
  })

  it('takes the answer of a call at most once: a call it was fed is refused whenever it is fed again (AG-60)', () => {
    fc.assert(
      fc.property(graphs, picksArb, (graph, picks) => {
        for (const trace of run(graph, picks))
          for (const fed of trace.fed)
            expect(step(graph, trace.state, fed, BUDGET)).toHaveProperty('failure')
      }),
      RUNS,
    )
  })

  it('numbers its calls one after another from one', () => {
    fc.assert(
      fc.property(graphs, picksArb, (graph, picks) => {
        const { calls } = run(graph, picks).at(-1)!
        expect(calls.map(({ call }) => call)).toEqual(calls.map((_, at) => at + 1))
      }),
      RUNS,
    )
  })

  it('never walks a counted route more often than its bound, and never opens more shares than the limit', () => {
    fc.assert(
      fc.property(graphs, picksArb, (graph, picks) => {
        for (const trace of run(graph, picks))
          for (const region of standings(standingOf(graph, trace))) {
            for (const { times, max } of region.walked)
              if (max !== null) expect(times).toBeLessThanOrEqual(max)
            const open = (region.shares ?? []).filter(share => typeof share !== 'string')
            expect(open.length).toBeLessThanOrEqual(3)
          }
      }),
      RUNS,
    )
  })

  const refolds = (again: (graph: ReturnType<typeof graphOf>, last: Trace) => Trace) => () =>
    fc.assert(
      fc.property(graphs, picksArb, (graph, picks) => {
        const last = run(graph, picks).at(-1)!
        const folded = again(graph, last)
        expect(folded.state).toEqual(last.state)
        expect(folded.calls).toEqual(last.calls)
      }),
      RUNS,
    )
  const inOrder = (graph: ReturnType<typeof graphOf>, last: Trace, order = last.fed) =>
    order.reduce((trace, fed) => feed(graph, trace, fed), begin(graph))

  it(
    'folds what it was fed, in the order it was fed, to the same state and the same calls',
    refolds(inOrder),
  )

  it('is told apart from a fold that sorts what was fed by call number', () => {
    const sorted = (graph: ReturnType<typeof graphOf>, last: Trace) =>
      inOrder(
        graph,
        last,
        [...last.fed].sort((left, right) => left.call - right.call),
      )
    expect(refolds(sorted)).toThrow(/Property failed/u)
  })

  const resumes = (cached: (state: LoopEngineState) => LoopEngineState) => () =>
    fc.assert(
      fc.property(graphs, picksArb, fc.nat(), (graph, picks, cut) => {
        const traces = run(graph, picks)
        const last = traces.at(-1)!
        const at = cut % traces.length
        const copy = cached(JSON.parse(JSON.stringify(traces[at]!.state)) as LoopEngineState)
        const resumed = last.fed
          .slice(at)
          .reduce(
            (trace, fed, index) => feed(graph, trace, fed, index === 0 ? copy : trace.state),
            traces[at]!,
          )
        expect(resumed.state).toEqual(last.state)
        expect(resumed.calls).toEqual(last.calls)
      }),
      RUNS,
    )

  it(
    'goes on from a state written out and read back at any point as from the state itself',
    resumes(state => state),
  )

  it('is told apart from a cache that drops how often the bounded routes were walked', () => {
    const forget = (region: LoopRegionState): LoopRegionState => ({
      ...region,
      walked: {},
      waiting:
        region.waiting.for !== 'shares'
          ? region.waiting
          : {
              ...region.waiting,
              open: Object.fromEntries(
                Object.entries(region.waiting.open).map(([share, open]) => [
                  share,
                  { ...open, region: forget(open.region) },
                ]),
              ),
            },
    })
    expect(resumes(state => ({ ...state, root: forget(state.root) }))).toThrow(/Property failed/u)
  })

  it('was tried on runs with maps, withdrawn shares, used-up bounds and failures', () => {
    const runs = fc
      .sample(fc.tuple(graphs, picksArb), RUNS)
      .map(([graph, picks]) => ({ graph, traces: run(graph, picks) }))
    const some = (of: (graph: ReturnType<typeof graphOf>, trace: Trace) => boolean) =>
      runs.filter(({ graph, traces }) => traces.some(trace => of(graph, trace))).length
    const regions = (graph: ReturnType<typeof graphOf>, trace: Trace) =>
      standings(standingOf(graph, trace))

    expect(some((graph, trace) => regions(graph, trace).length > 1)).toBeGreaterThan(30)
    expect(
      some((_, trace) => trace.calls.some(({ ask }) => ask.kind === 'withdraw')),
    ).toBeGreaterThan(15)
    expect(
      some((graph, trace) =>
        regions(graph, trace).some(({ shares }) =>
          shares?.some(share => typeof share !== 'string' && share.withdrawn),
        ),
      ),
    ).toBeGreaterThan(10)
    expect(
      some((graph, trace) =>
        regions(graph, trace).some(({ walked }) => walked.some(({ times, max }) => times === max)),
      ),
    ).toBeGreaterThan(20)
    expect(some((_, trace) => trace.state.fault !== null)).toBeGreaterThan(5)
    expect(some((_, trace) => trace.fed.length >= 10)).toBeGreaterThan(30)
  })
})
