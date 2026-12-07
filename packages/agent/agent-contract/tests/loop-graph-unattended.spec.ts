import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  loopGraphData,
  parseLoopGraph,
  unattendedLoopGraph,
  type LoopGraph,
} from '@omne-harness/agent-contract'
import { regionArb, regionsOf, waitsForPerson } from './loop-graph-arbitrary.ts'
import { conversing, fanning, graphOf } from './loop-graph-samples.ts'

const RUNS = { seed: 20261203, numRuns: 300 }

const blockedThenWaits = () => {
  const graph = conversing()
  graph['nodes']['model']['exits']['blocked'] = {
    set: { reply: 'null' },
    to: 'wait',
    back: 'budget',
  }
  graph['nodes']['wait'] = {
    kind: 'take',
    wait: true,
    exits: {
      taken: { set: { progression: 'answer.progression' }, to: 'hear', back: 'budget' },
      nobody: { to: 'fail' },
    },
  }
  graph['nodes']['hear'] = { kind: 'compact', exits: { done: { to: 'model', back: 'budget' } } }
  return graph
}

describe('a graph as data', () => {
  it('writes a checked graph back as data that reads as the same graph', () => {
    for (const raw of [conversing(), fanning(), blockedThenWaits()]) {
      const graph = graphOf(raw)
      expect(graphOf(loopGraphData(graph))).toEqual(graph)
    }
  })

  it('writes any graph that follows the rules back as the same graph', () => {
    fc.assert(
      fc.property(regionArb(), raw => {
        const graph = graphOf(raw)
        expect(graphOf(loopGraphData(graph))).toEqual(graph)
      }),
      RUNS,
    )
  })
})

describe('the graph an execution uses when nobody can be waited for', () => {
  it('makes a node that waits for a person leave, without a call, by its exit for nobody', () => {
    const attended = graphOf(blockedThenWaits())
    const unattended = unattendedLoopGraph(attended)

    expect(unattended.nodes['wait']).toEqual({
      kind: 'choice',
      evaluated: { guarded: [], otherwise: { to: 'fail', set: {}, back: null } },
    })
  })

  it('leaves a take that waits for named sources as it is, with its exits: it waits for no person (AG-61)', () => {
    const raw = blockedThenWaits()
    raw['nodes']['wait'] = {
      kind: 'take',
      wait: ['session.background-outcome'],
      most: 1,
      exits: { taken: { to: 'hear', back: 'budget' }, unreachable: { to: 'fail' } },
    }
    const attended = graphOf(raw)

    expect(unattendedLoopGraph(attended).nodes['wait']).toEqual(attended.nodes['wait'])
  })

  it('leaves every route into that node as it was, with what it sets and its bound', () => {
    const attended = graphOf(blockedThenWaits())

    expect(unattendedLoopGraph(attended).nodes['model']).toEqual(attended.nodes['model'])
  })

  it('drops the nodes only the taken exit of that node reached', () => {
    const unattended = unattendedLoopGraph(graphOf(blockedThenWaits()))

    expect(Object.keys(unattended.nodes).sort()).toEqual([
      'act',
      'fail',
      'finish',
      'model',
      'take',
      'wait',
    ])
  })

  it('answers a graph that waits for nobody as it is', () => {
    const graph = graphOf(fanning())

    expect(unattendedLoopGraph(graph)).toEqual(graph)
  })

  it('accepts a start that waits for a person', () => {
    const graph = graphOf({
      start: 'wait',
      nodes: {
        wait: {
          kind: 'take',
          wait: true,
          exits: { taken: { to: 'done' }, nobody: { to: 'none' } },
        },
        done: { kind: 'finish', exits: { vetoed: { to: 'none' } } },
        none: { kind: 'fail', reason: "'nobody to wait for'" },
      },
    })

    expect(Object.keys(unattendedLoopGraph(graph).nodes)).toEqual(['wait', 'none'])
  })

  const holds = (derive: (graph: LoopGraph) => LoopGraph) => () =>
    fc.assert(
      fc.property(regionArb(), raw => {
        const attended = graphOf(raw)
        const unattended = derive(attended)
        const everyNode = regionsOf(unattended).flatMap(region => Object.values(region.nodes))

        expect(everyNode.filter(waitsForPerson)).toEqual([])
        expect(graphOf(loopGraphData(unattended))).toEqual(unattended)
        for (const [name, node] of Object.entries(unattended.nodes)) {
          const was = attended.nodes[name]!
          if (!waitsForPerson(was)) expect(node).toEqual(was)
        }
      }),
      RUNS,
    )

  it(
    'has no node that waits for a person, still passes the check, and keeps every other node as it was',
    holds(unattendedLoopGraph),
  )

  it('is told apart from a derivation that leaves the waiting nodes in', () => {
    expect(holds(graph => graph)).toThrow(/Property failed[\s\S]*Counterexample[^\n]*"wait":true/u)
  })

  it('is tried on graphs that wait for a person, at the top and beside maps', () => {
    const graphs = fc
      .sample(regionArb(), { ...RUNS, numRuns: 2 * RUNS.numRuns })
      .map(raw => graphOf(raw))
    const waiting = graphs.filter(graph => Object.values(graph.nodes).some(waitsForPerson))
    const nested = graphs.filter(graph => regionsOf(graph).length > 1)

    expect(waiting.length).toBeGreaterThan(30)
    expect(nested.length).toBeGreaterThan(30)
    expect(waiting.filter(graph => nested.includes(graph)).length).toBeGreaterThan(10)
    expect(parseLoopGraph(loopGraphData(graphs[0]!), LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
  })
})
