import { describe, expect, it } from 'vitest'
import { loopNodeExits } from '@omne-harness/agent-contract'
import { conversing, fanning, graphOf } from './loop-graph-samples.ts'

describe('a loop graph that follows every rule', () => {
  it('reads an exit as its guarded routes and the route for the rest', () => {
    const { nodes } = graphOf(conversing())

    expect(nodes['take']).toEqual({
      kind: 'call',
      entry: 'take',
      request: {},
      exits: {
        taken: {
          guarded: [],
          otherwise: { to: 'model', set: { progression: 'answer.progression' }, back: null },
        },
      },
      unattended: null,
    })
    expect(loopNodeExits(nodes['model']!).find(([outcome]) => outcome === 'reply')?.[1]).toEqual({
      guarded: [
        { when: 'size(answer.actions) > 0', to: 'act', set: { reply: 'answer' }, back: null },
        { when: "progression == 'continue'", to: 'take', set: {}, back: { by: 'budget' } },
      ],
      otherwise: { to: 'finish', set: {}, back: null },
    })
  })

  it('reads the bound of a route back as the budget or a count with where to go after it', () => {
    const { nodes } = graphOf(conversing())
    const exits = Object.fromEntries(loopNodeExits(nodes['model']!))

    expect(exits['lost']?.otherwise.back).toEqual({ by: 'budget' })
    expect(exits['rejected']?.otherwise.back).toEqual({ by: 'count', max: 3, exhausted: 'fail' })
  })

  it('reads each request field as the catalog says: an expression or a literal', () => {
    const { nodes } = graphOf({
      start: 'wait',
      nodes: {
        wait: { kind: 'take', wait: true, exits: { taken: { to: 'act' }, nobody: { to: 'fail' } } },
        act: { kind: 'act', actions: "['a1']", exits: { done: { to: 'fail' } } },
        fail: { kind: 'fail', reason: "'over'", cause: 'cannot-fit' },
      },
    })

    expect(nodes['wait']).toMatchObject({
      request: { wait: { form: 'literal', value: true } },
      unattended: 'nobody',
    })
    expect(nodes['act']).toMatchObject({
      request: { actions: { form: 'expression', source: "['a1']" } },
    })
    expect(nodes['fail']).toEqual({
      kind: 'call',
      entry: 'fail',
      request: {
        reason: { form: 'expression', source: "'over'" },
        cause: { form: 'literal', value: 'cannot-fit' },
      },
      exits: {},
      unattended: null,
    })
  })

  it('reads a region without variables as one with none', () => {
    expect(graphOf({ start: 'end', nodes: { end: { kind: 'fail', reason: "'x'" } } }).vars).toEqual(
      {},
    )
  })

  it('reads a map with its sub-region and the nodes that end a share of it', () => {
    const graph = graphOf(fanning())
    const each = graph.nodes['each']

    expect(each).toMatchObject({ kind: 'map', over: 'items', join: 'settle', limit: 2 })
    expect(each?.kind === 'map' && each.body.start).toBe('read')
    expect(each?.kind === 'map' && each.body.nodes['ok']).toEqual({ kind: 'return', value: 'got' })
    expect(each?.kind === 'map' && each.body.nodes['bad']).toEqual({
      kind: 'raise',
      reason: "'not read'",
    })
    expect(loopNodeExits(each!).map(([outcome]) => outcome)).toEqual(['done'])
  })

  it('reads a choice as the one exit it evaluates', () => {
    const { nodes } = graphOf({
      start: 'pick',
      vars: { n: 0 },
      nodes: {
        pick: { kind: 'choice', exits: { evaluated: [{ when: 'n > 0', to: 'a' }, { to: 'b' }] } },
        a: { kind: 'fail', reason: "'a'" },
        b: { kind: 'fail', reason: "'b'" },
      },
    })

    expect(nodes['pick']).toEqual({
      kind: 'choice',
      evaluated: {
        guarded: [{ when: 'n > 0', to: 'a', set: {}, back: null }],
        otherwise: { to: 'b', set: {}, back: null },
      },
    })
  })
})
