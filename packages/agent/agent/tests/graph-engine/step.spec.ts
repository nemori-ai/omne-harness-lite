import { describe, expect, it } from 'vitest'
import type { LoopData } from '@omne-harness/agent-contract'
import { start, step, type LoopEngineCall } from '../../src/graph-engine/index.ts'
import { graphOf } from './representative.ts'
import { begin, BUDGET, feed, standingOf, type Trace } from './support.ts'

const tool = (
  name: string,
  result: unknown,
  otherwise: unknown = { to: 'end' },
  more: object = {},
) => ({
  kind: 'tool',
  name: `'${name}'`,
  ...more,
  exits: { result, failed: otherwise, blocked: otherwise },
})
const end = { kind: 'fail', reason: "'over'" }
const asks = ({ calls }: Trace) =>
  calls.map(({ call, place, ask }: LoopEngineCall) =>
    ask.kind === 'withdraw'
      ? `${String(call)} withdraw ${String(ask.of)}`
      : `${String(call)} ${[...place.shares.map(({ map, share }) => `${map}[${String(share)}]`), place.node].join('/')}`,
  )
const answer = (
  graph: ReturnType<typeof graphOf>,
  trace: Trace,
  call: number,
  outcome: string,
  data: LoopData = null,
) => feed(graph, trace, { call, outcome, data })
const fanning = (join: 'settle' | 'first', limit: number | null, over = '[10, 20, 30]') =>
  graphOf({
    start: 'fan',
    vars: { base: 1, got: null },
    nodes: {
      fan: {
        kind: 'map',
        over,
        join,
        limit,
        body: {
          start: 'work',
          vars: { seen: null },
          nodes: {
            work: tool(
              'work',
              { set: { seen: 'answer' }, to: 'good' },
              { to: 'bad' },
              { arguments: "{'item': item, 'index': index, 'base': base}" },
            ),
            good: { kind: 'return', value: "{'item': item, 'seen': seen}" },
            bad: { kind: 'raise', reason: 'index' },
          },
        },
        exits:
          join === 'settle'
            ? { done: { set: { got: 'answer' }, to: 'tell' } }
            : {
                won: { set: { got: 'answer' }, to: 'tell' },
                none: { set: { got: 'answer' }, to: 'tell' },
              },
      },
      tell: tool('tell', { to: 'end' }, { to: 'end' }, { arguments: 'got' }),
      end,
    },
  })
const lastRequest = (trace: Trace) => {
  const { ask } = trace.calls.at(-1)!
  return ask.kind === 'node' ? ask.request : null
}

describe('one step of the engine', () => {
  it('begins by asking the call of the start, with what its fields evaluate to', () => {
    const graph = graphOf({
      start: 'ask',
      vars: { count: 2 },
      nodes: {
        ask: tool('read', { to: 'end' }, { to: 'end' }, { arguments: "{'n': count + 1}" }),
        end,
      },
    })

    expect(start(graph, BUDGET)).toEqual({
      state: {
        issued: 1,
        withdrawals: [],
        fault: null,
        tally: { exits: {}, shares: {} },
        root: { node: 'ask', vars: { count: 2 }, walked: {}, waiting: { for: 'call', call: 1 } },
      },
      calls: [
        {
          call: 1,
          place: { shares: [], node: 'ask' },
          ask: { kind: 'node', entry: 'tool', request: { name: 'read', arguments: { n: 3 } } },
        },
      ],
      transitions: 1,
    })
  })

  it('passes a literal field on as it is written', () => {
    const graph = graphOf({
      start: 'pass',
      nodes: {
        pass: {
          kind: 'extend',
          point: 'ready',
          side: 'after',
          object: "{'a': 1}",
          exits: { passed: { to: 'end' } },
        },
        end,
      },
    })

    expect(lastRequest(begin(graph))).toEqual({ point: 'ready', side: 'after', object: { a: 1 } })
  })

  it('leaves by the first route whose condition holds, and by the route for the rest when none does', () => {
    const graph = graphOf({
      start: 'ask',
      nodes: {
        ask: tool('read', [
          { when: 'answer.n > 5', to: 'big' },
          { when: 'answer.n > 1', to: 'some' },
          { to: 'end' },
        ]),
        big: tool('big', { to: 'end' }),
        some: tool('some', { to: 'end' }),
        end,
      },
    })
    const went = (n: number) =>
      standingOf(graph, answer(graph, begin(graph), 1, 'result', { n })).node

    expect([9, 3, 0].map(went)).toEqual(['big', 'some', 'end'])
    expect(standingOf(graph, answer(graph, begin(graph), 1, 'result', { n: 3 })).walked).toEqual([])
  })

  it('sets the variables of a route all at once, each from the values before', () => {
    const graph = graphOf({
      start: 'ask',
      vars: { a: 1, b: 2, text: null },
      nodes: {
        ask: tool('read', { set: { a: 'b', b: 'a', text: 'answer.text' }, to: 'tell' }),
        tell: tool(
          'tell',
          { to: 'end' },
          { to: 'end' },
          { arguments: "{'a': a, 'b': b, 'text': text}" },
        ),
        end,
      },
    })

    expect(lastRequest(answer(graph, begin(graph), 1, 'result', { text: 'hi' }))).toMatchObject({
      arguments: { a: 2, b: 1, text: 'hi' },
    })
  })

  it('walks a counted route as often as its bound and then goes where the bound says, still setting what the route sets', () => {
    const graph = graphOf({
      start: 'try',
      vars: { tries: 0 },
      nodes: {
        try: tool(
          'try',
          { to: 'end' },
          { set: { tries: 'tries + 1' }, to: 'try', back: { max: 2, exhausted: 'gave_up' } },
        ),
        gave_up: tool('report', { to: 'end' }, { to: 'end' }, { arguments: 'tries' }),
        end,
      },
    })
    const failing = [1, 2, 3].reduce(
      (trace, call) => answer(graph, trace, call, 'failed'),
      begin(graph),
    )

    expect(asks(failing)).toEqual(['1 try', '2 try', '3 try', '4 gave_up'])
    expect(lastRequest(failing)).toMatchObject({ arguments: 3 })
    expect(
      standingOf(graph, answer(graph, answer(graph, begin(graph), 1, 'failed'), 2, 'failed'))
        .walked,
    ).toEqual([{ node: 'try', exit: 'failed', route: 0, times: 2, max: 2 }])
  })

  it('walks through choices without a call and counts each node it enters', () => {
    const graph = graphOf({
      start: 'a',
      vars: { n: 0 },
      nodes: {
        a: { kind: 'choice', exits: { evaluated: { set: { n: 'n + 1' }, to: 'b' } } },
        b: {
          kind: 'choice',
          exits: { evaluated: [{ when: 'n < 3', to: 'a', back: 'budget' }, { to: 'end' }] },
        },
        end,
      },
    })
    const begun = start(graph, BUDGET)

    expect(begun.transitions).toBe(7)
    expect(begun.state.root).toMatchObject({
      node: 'end',
      vars: { n: 3 },
      walked: { 'b/evaluated/0': 2 },
    })
  })
})

describe('a map', () => {
  it('opens a share per item up to its limit, each reading its item, its index and the variables around it', () => {
    const trace = begin(fanning('settle', 2))

    expect(asks(trace)).toEqual(['1 fan[0]/work', '2 fan[1]/work'])
    expect(lastRequest(trace)).toMatchObject({ arguments: { item: 20, index: 1, base: 1 } })
  })

  it('opens the next share when one ends, and leaves with the results in the order of the items', () => {
    const graph = fanning('settle', 2)
    const second = answer(graph, begin(graph), 2, 'result', 'b')
    const third = answer(graph, second, 3, 'failed')
    const done = answer(graph, third, 1, 'result', 'a')

    expect(asks(done)).toEqual(['1 fan[0]/work', '2 fan[1]/work', '3 fan[2]/work', '4 tell'])
    expect(lastRequest(done)).toMatchObject({
      arguments: {
        results: [
          { ok: true, value: { item: 10, seen: 'a' } },
          { ok: true, value: { item: 20, seen: 'b' } },
          { ok: false, reason: 2 },
        ],
      },
    })
  })

  it('starts each share with the variables its body declares', () => {
    const graph = graphOf({
      start: 'fan',
      vars: { got: null },
      nodes: {
        fan: {
          kind: 'map',
          over: '[1, 2]',
          join: 'settle',
          body: {
            start: 'out',
            vars: { seen: 'nothing yet' },
            nodes: { out: { kind: 'return', value: 'seen' } },
          },
          exits: { done: { set: { got: 'answer.results' }, to: 'tell' } },
        },
        tell: tool('tell', { to: 'end' }, { to: 'end' }, { arguments: 'got' }),
        end,
      },
    })

    expect(lastRequest(begin(graph))).toMatchObject({
      arguments: [
        { ok: true, value: 'nothing yet' },
        { ok: true, value: 'nothing yet' },
      ],
    })
  })

  it('leaves at once over an empty list', () => {
    expect(lastRequest(begin(fanning('settle', null, '[]')))).toMatchObject({
      arguments: { results: [] },
    })
    expect(lastRequest(begin(fanning('first', null, '[]')))).toMatchObject({
      arguments: { results: [] },
    })
  })

  it('withdraws the calls of the other shares when the first one returns, and opens no more', () => {
    const graph = fanning('first', 2)
    const won = answer(graph, begin(graph), 2, 'result', 'b')

    expect(asks(won)).toEqual(['1 fan[0]/work', '2 fan[1]/work', '3 withdraw 1'])
    expect(won.calls.at(-1)!.place).toEqual({ shares: [{ map: 'fan', share: 0 }], node: 'work' })
    expect(standingOf(graph, won).shares).toMatchObject([
      { node: 'work', call: 1, withdrawn: true },
      'returned',
      'unopened',
    ])
  })

  it('leaves with the winner only after every withdrawn share was answered, whatever the answers are', () => {
    const graph = fanning('first', 2)
    const won = answer(graph, begin(graph), 2, 'result', 'b')
    const withdrawn = answer(graph, won, 3, 'withdrawn')

    expect(standingOf(graph, withdrawn).node).toBe('fan')
    const left = answer(graph, withdrawn, 1, 'result', 'too late')
    expect(asks(left).at(-1)).toBe('4 tell')
    expect(lastRequest(left)).toMatchObject({
      arguments: { value: { item: 20, seen: 'b' }, index: 1 },
    })
  })

  it('answers that none returned when every share raised', () => {
    const graph = fanning('first', null, '[10, 20]')
    const none = answer(graph, answer(graph, begin(graph), 1, 'failed'), 2, 'blocked')

    expect(lastRequest(none)).toMatchObject({
      arguments: {
        results: [
          { ok: false, reason: 0 },
          { ok: false, reason: 1 },
        ],
      },
    })
  })
})

describe('what the engine refuses and what makes an execution fail', () => {
  const graph = graphOf({
    start: 'ask',
    vars: { n: 0 },
    nodes: {
      ask: tool('read', [{ when: 'answer.count', to: 'end' }, { to: 'end' }], {
        set: { n: 'answer.missing' },
        to: 'end',
      }),
      end,
    },
  })

  it('refuses an answer to a call that was not asked, or was answered already, and leaves the state as it was', () => {
    const begun = begin(graph)
    const answered = answer(graph, begun, 1, 'result', { count: true })

    expect(step(graph, begun.state, { call: 7, outcome: 'result', data: null }, BUDGET)).toEqual({
      failure: { code: 'not-waiting', reason: 'call 7 is not waited for' },
    })
    expect(
      step(graph, answered.state, { call: 1, outcome: 'result', data: null }, BUDGET),
    ).toMatchObject({
      failure: { code: 'not-waiting' },
    })
  })

  it('refuses a second answer to a withdrawal', () => {
    const fan = fanning('first', 2)
    const withdrawn = answer(fan, answer(fan, begin(fan), 2, 'result', 'b'), 3, 'withdrawn')

    expect(withdrawn.state.withdrawals).toEqual([])
    expect(
      step(fan, withdrawn.state, { call: 3, outcome: 'withdrawn', data: null }, BUDGET),
    ).toMatchObject({
      failure: { code: 'not-waiting' },
    })
  })

  it('refuses an outcome the node has no exit for', () => {
    expect(
      step(graph, begin(graph).state, { call: 1, outcome: 'vetoed', data: null }, BUDGET),
    ).toEqual({
      failure: { code: 'no-such-outcome', reason: 'ask has no outcome "vetoed"' },
    })
    expect(
      step(graph, begin(graph).state, { call: 1, outcome: 'toString', data: null }, BUDGET),
    ).toMatchObject({
      failure: { code: 'no-such-outcome' },
    })
  })

  it('fails the execution when an expression cannot be evaluated, saying where, and asks nothing more', () => {
    const begun = begin(graph)
    const failed = step(graph, begun.state, { call: 1, outcome: 'failed', data: {} }, BUDGET)

    expect(failed).toMatchObject({
      ok: {
        calls: [],
        state: {
          ...begun.state,
          fault: { place: { shares: [], node: 'ask' }, exit: 'failed', source: 'answer.missing' },
        },
      },
    })
  })

  it('fails the execution when a condition answers neither true nor false', () => {
    const failed = answer(graph, begin(graph), 1, 'result', { count: 3 })

    expect(failed.state.fault).toEqual({
      kind: 'evaluation',
      place: { shares: [], node: 'ask' },
      exit: 'result',
      source: 'answer.count',
      reason: 'the condition answers neither true nor false',
    })
  })

  it('refuses every answer once the execution has failed', () => {
    const failed = answer(graph, begin(graph), 1, 'result', { count: 3 })

    expect(
      step(graph, failed.state, { call: 1, outcome: 'blocked', data: null }, BUDGET),
    ).toMatchObject({
      failure: { code: 'failed' },
    })
  })

  it('fails the execution when a map runs over what is no list', () => {
    expect(begin(fanning('settle', null, 'base')).state.fault).toMatchObject({
      place: { shares: [], node: 'fan' },
      source: 'base',
      reason: 'over does not answer a list',
    })
  })

  it('fails the execution that walks more transitions in one step than the budget, and asks none of its calls', () => {
    const spinning = graphOf({
      start: 'ask',
      nodes: {
        ask: tool('read', { to: 'spin' }),
        spin: { kind: 'choice', exits: { evaluated: { to: 'spin', back: 'budget' } } },
        end,
      },
    })
    const spun = step(
      spinning,
      begin(spinning).state,
      { call: 1, outcome: 'result', data: null },
      { transitions: 50 },
    )

    expect(spun).toMatchObject({
      ok: {
        calls: [],
        transitions: 51,
        state: {
          issued: 1,
          fault: { kind: 'transitions', reason: 'more than 50 transitions without a call' },
        },
      },
    })
  })

  it('does not change the state it is given', () => {
    const fan = fanning('first', 2)
    const begun = begin(fan)
    const before = JSON.stringify(begun.state)
    step(fan, begun.state, { call: 2, outcome: 'result', data: 'b' }, BUDGET)

    expect(JSON.stringify(begun.state)).toBe(before)
  })
})
