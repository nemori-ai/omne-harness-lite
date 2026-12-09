import { expect, it } from 'vitest'
import { OFFICIAL_GRAPH } from '../../src/official-loop/graph.ts'
import { finalStanding, start, step } from '../../src/graph-engine/index.ts'
import { graphOf } from './representative.ts'
import { begin, feed } from './support.ts'

// Where an execution ends on its graph: how often each exit was taken, how each share of a map ended (C311).

const tool = (name: string, result: unknown, otherwise: unknown) => ({
  kind: 'tool',
  name: `'${name}'`,
  exits: { result, failed: otherwise, blocked: otherwise },
})
const fanning = graphOf({
  start: 'fan',
  vars: { got: null },
  nodes: {
    fan: {
      kind: 'map',
      over: '[10, 20, 30]',
      join: 'settle',
      limit: null,
      body: {
        start: 'work',
        vars: {},
        nodes: {
          work: tool('work', { to: 'good' }, { to: 'bad' }),
          good: { kind: 'return', value: 'item' },
          bad: { kind: 'raise', reason: 'index' },
        },
      },
      exits: { done: { set: { got: 'answer' }, to: 'tell' } },
    },
    tell: tool('tell', { to: 'end' }, { to: 'end' }),
    end: { kind: 'fail', reason: "'over'" },
  },
})

it('counts every exit each node took, inside a map under its path, lists the ones never taken, and how each share ended', () => {
  let trace = begin(fanning)
  trace = feed(fanning, trace, { call: 1, outcome: 'result', data: null })
  trace = feed(fanning, trace, { call: 2, outcome: 'failed', data: null })
  trace = feed(fanning, trace, { call: 3, outcome: 'result', data: null })
  trace = feed(fanning, trace, { call: 4, outcome: 'result', data: null })
  expect(finalStanding(fanning, trace.state)).toEqual({
    exits: [
      { node: 'fan', exit: 'done', to: 'tell', times: 1 },
      { node: 'fan/work', exit: 'result', to: 'good', times: 2 },
      { node: 'fan/work', exit: 'failed', to: 'bad', times: 1 },
      { node: 'fan/work', exit: 'blocked', to: 'bad', times: 0 },
      { node: 'tell', exit: 'result', to: 'end', times: 1 },
      { node: 'tell', exit: 'failed', to: 'end', times: 0 },
      { node: 'tell', exit: 'blocked', to: 'end', times: 0 },
    ],
    shares: [{ node: 'fan', returned: 2, raised: 1, withdrawn: 0 }],
    stopped: [],
  })
})

it('counts which way an exit went: of a judged exit with two ways, the one taken, the other at none (C406)', () => {
  const judged = graphOf({
    start: 'ask',
    vars: {},
    nodes: {
      ask: {
        kind: 'tool',
        name: "'ask'",
        exits: {
          result: [{ when: 'answer.n > 5', to: 'big' }, { to: 'small' }],
          failed: { to: 'small' },
          blocked: { to: 'small' },
        },
      },
      big: tool('big', { to: 'end' }, { to: 'end' }),
      small: tool('small', { to: 'end' }, { to: 'end' }),
      end: { kind: 'fail', reason: "'over'" },
    },
  })
  const trace = feed(judged, begin(judged), { call: 1, outcome: 'result', data: { n: 7 } })
  expect(finalStanding(judged, trace.state).exits.filter(({ node }) => node === 'ask')).toEqual([
    { node: 'ask', exit: 'result', to: 'big', times: 1 },
    { node: 'ask', exit: 'result', to: 'small', times: 0 },
    { node: 'ask', exit: 'failed', to: 'small', times: 0 },
    { node: 'ask', exit: 'blocked', to: 'small', times: 0 },
  ])
})

it('counts a way back and the way it falls to once its bound is used up apart (C406)', () => {
  const twice = graphOf({
    start: 'again',
    vars: {},
    nodes: {
      again: tool('again', { to: 'again', back: { max: 1, exhausted: 'end' } }, { to: 'end' }),
      end: { kind: 'fail', reason: "'over'" },
    },
  })
  let trace = feed(twice, begin(twice), { call: 1, outcome: 'result', data: null })
  trace = feed(twice, trace, { call: 2, outcome: 'result', data: null })
  expect(finalStanding(twice, trace.state).exits).toEqual([
    { node: 'again', exit: 'result', to: 'again', times: 1 },
    { node: 'again', exit: 'result', to: 'end', times: 1 },
    { node: 'again', exit: 'failed', to: 'end', times: 0 },
    { node: 'again', exit: 'blocked', to: 'end', times: 0 },
  ])
})

it('counts the calls the execution still waited for when it ended, by node, inside a map under its path (C307)', () => {
  let trace = begin(fanning)
  expect(finalStanding(fanning, trace.state).stopped).toEqual([{ node: 'fan/work', times: 3 }])
  trace = feed(fanning, trace, { call: 1, outcome: 'result', data: null })
  expect(finalStanding(fanning, trace.state).stopped).toEqual([{ node: 'fan/work', times: 2 }])
  trace = feed(fanning, trace, { call: 2, outcome: 'failed', data: null })
  trace = feed(fanning, trace, { call: 3, outcome: 'result', data: null })
  expect(finalStanding(fanning, trace.state).stopped).toEqual([{ node: 'tell', times: 1 }])
})

it('counts no share of a map the execution never reached, each kind of end at none', () => {
  const skipping = graphOf({
    start: 'first',
    vars: { got: null },
    nodes: {
      first: tool('first', { to: 'end' }, { to: 'fan' }),
      fan: {
        kind: 'map',
        over: '[1]',
        join: 'settle',
        limit: null,
        body: {
          start: 'work',
          vars: {},
          nodes: {
            work: tool('work', { to: 'good' }, { to: 'good' }),
            good: { kind: 'return', value: 'item' },
          },
        },
        exits: { done: { to: 'end' } },
      },
      end: { kind: 'fail', reason: "'over'" },
    },
  })
  const trace = feed(skipping, begin(skipping), { call: 1, outcome: 'result', data: null })
  expect(finalStanding(skipping, trace.state).shares).toEqual([
    { node: 'fan', returned: 0, raised: 0, withdrawn: 0 },
  ])
})

it('names the shares of a map inside the body of another by its path', () => {
  const nested = graphOf({
    start: 'first',
    vars: { got: null },
    nodes: {
      first: tool('first', { to: 'end' }, { to: 'fan' }),
      fan: {
        kind: 'map',
        over: '[1]',
        join: 'settle',
        limit: null,
        body: {
          start: 'inner',
          vars: {},
          nodes: {
            inner: {
              kind: 'map',
              over: '[1]',
              join: 'settle',
              limit: null,
              body: {
                start: 'work',
                vars: {},
                nodes: {
                  work: tool('work', { to: 'good' }, { to: 'good' }),
                  good: { kind: 'return', value: 'item' },
                },
              },
              exits: { done: { to: 'kept' } },
            },
            kept: { kind: 'return', value: 'item' },
          },
        },
        exits: { done: { to: 'end' } },
      },
      end: { kind: 'fail', reason: "'over'" },
    },
  })
  const trace = feed(nested, begin(nested), { call: 1, outcome: 'result', data: null })
  expect(finalStanding(nested, trace.state).shares.map(({ node }) => node)).toEqual([
    'fan',
    'fan/inner',
  ])
})

it.each(['finish', 'fail'] as const)(
  'counts no call stopped at a %s: there the execution waits for its own end, not for work',
  kind => {
    const end =
      kind === 'finish'
        ? { kind, exits: { vetoed: { to: 'end', back: 'budget' } } }
        : { kind, reason: "'over'" }
    const ending = graphOf({
      start: 'first',
      vars: {},
      nodes: { first: tool('first', { to: 'end' }, { to: 'end' }), end },
    })
    const before = begin(ending)
    expect(finalStanding(ending, before.state).stopped).toEqual([{ node: 'first', times: 1 }])
    const at = feed(ending, before, { call: 1, outcome: 'result', data: null })
    expect(finalStanding(ending, at.state).stopped).toEqual([])
  },
)

const official = graphOf(OFFICIAL_GRAPH)

function conversed(turns: number) {
  let { state } = start(official, { transitions: 100 })
  for (let call = 1; call <= turns * 2; call += 1) {
    const fed =
      call % 2 === 1
        ? { call, outcome: 'taken', data: { progression: 'continue' } }
        : { call, outcome: 'reply', data: { actions: [] } }
    const next = step(official, state, fed, { transitions: 100 })
    if (!('ok' in next)) throw new Error(next.failure.reason)
    state = next.ok.state
  }
  return finalStanding(official, state)
}

it('is as large however long the record was: ten times the turns, the same entries and, the counts aside, the same bytes', () => {
  const [short, long] = [10, 100].map(conversed)
  expect(long!.exits).toHaveLength(short!.exits.length)
  const masked = (standing: unknown) => JSON.stringify(standing).replace(/\d+/gu, '0')
  expect(masked(long)).toBe(masked(short))
  expect(long).not.toEqual(short)
})
