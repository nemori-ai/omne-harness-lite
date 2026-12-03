import { describe, expect, it } from 'vitest'
import { OFFICIAL_GRAPH } from '../../src/official-loop/graph.ts'
import { graphOf } from './representative.ts'
import { begin, feed } from './support.ts'
import { start, step } from '../../src/graph-engine/index.ts'

const graph = graphOf(OFFICIAL_GRAPH)

// A conversation of so many turns on the official loop: what each step costs, and how large the state ends,
// the digits of its counters aside.
function converse(turns: number) {
  let { state } = start(graph, { transitions: 100 })
  const perStep: number[] = []
  for (let call = 1; call <= turns * 2; call += 1) {
    const taking = call % 2 === 1
    const fed = taking
      ? { call, outcome: 'taken', data: { progression: 'continue' } }
      : { call, outcome: 'reply', data: { actions: [] } }
    const next = step(graph, state, fed, { transitions: 100 })
    if (!('ok' in next)) throw new Error(next.failure.reason)
    perStep.push(next.ok.transitions)
    state = next.ok.state
  }
  return {
    most: Math.max(...perStep),
    total: perStep.reduce((sum, each) => sum + each, 0),
    size: JSON.stringify(state).replace(/\d+/gu, '0').length,
  }
}

it('walks as many transitions per answer, and keeps as large a state, however long the conversation was', () => {
  const [short, longer, long] = [10, 100, 1000].map(converse)

  expect([short!.most, longer!.most, long!.most]).toEqual([1, 1, 1])
  expect([longer!.size, long!.size]).toEqual([short!.size, short!.size])
})

it('folds a record from its start in transitions proportional to its length', () => {
  const [short, longer, long] = [10, 100, 1000].map(converse)

  expect([short!.total / 10, longer!.total / 100, long!.total / 1000]).toEqual([2, 2, 2])
})

it('keeps the official loop going through a turn', () => {
  const taken = feed(graph, begin(graph), {
    call: 1,
    outcome: 'taken',
    data: { progression: null },
  })
  const replied = feed(graph, taken, {
    call: 2,
    outcome: 'reply',
    data: { actions: [{ id: 'a1' }, { id: 'a2' }] },
  })

  expect(replied.calls.at(-1)).toMatchObject({
    place: { node: 'act' },
    ask: { entry: 'act', request: { actions: ['a1', 'a2'] } },
  })
})

describe('a graph that walks on without a call', () => {
  it('ends on the transitions fault however large the limit is, not on the depth of the walk', () => {
    const spinning = graphOf({
      start: 'spin',
      nodes: {
        spin: {
          kind: 'choice',
          exits: { evaluated: [{ when: 'true', to: 'spin', back: 'budget' }, { to: 'end' }] },
        },
        end: { kind: 'fail', reason: '"never"' },
      },
    })

    const begun = start(spinning, { transitions: 100_000 })

    expect(begun.calls).toEqual([])
    expect(begun.state.fault).toMatchObject({
      kind: 'transitions',
      reason: 'more than 100000 transitions without a call',
    })
  })

  // Shares that end without a call end inside the walk that opened them: the walk must not go deeper for each.
  const each = (over: string, more: object) => ({
    kind: 'map',
    over,
    join: 'settle',
    body: { start: 'out', nodes: { out: { kind: 'return' } } },
    ...more,
  })

  it('ends on the transitions fault when it goes round through a map whose shares make no call', () => {
    const round = each('[1]', { exits: { done: { to: 'round', back: 'budget' } } })
    const begun = start(graphOf({ start: 'round', nodes: { round } }), { transitions: 100_000 })

    expect(begun.calls).toEqual([])
    expect(begun.state.fault).toMatchObject({ kind: 'transitions' })
  })

  it.each([
    ['all at once', {}],
    ['one at a time', { limit: 1 }],
  ])('walks a map over a long list whose shares make no call, %s', (_, limit) => {
    const all = each('rows', { ...limit, exits: { done: { to: 'count', set: { got: 'answer' } } } })
    const leave = { to: 'done' }
    const count = {
      kind: 'tool',
      name: "'count'",
      arguments: 'size(got.results)',
      exits: { result: leave, failed: leave, blocked: leave },
    }
    const done = { kind: 'finish', exits: { vetoed: { to: 'done', back: 'budget' } } }
    const rows = Array.from({ length: 20_000 }, (_, at) => at)
    const graph = graphOf({ start: 'all', vars: { rows, got: null }, nodes: { all, count, done } })
    const begun = start(graph, { transitions: 100_000 })

    expect(begun.state.fault).toBeNull()
    expect(begun.calls).toMatchObject([
      { call: 1, ask: { entry: 'tool', request: { arguments: 20_000 } } },
    ])
  })
})
