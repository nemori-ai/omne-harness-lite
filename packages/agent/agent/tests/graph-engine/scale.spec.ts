import { expect, it } from 'vitest'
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
