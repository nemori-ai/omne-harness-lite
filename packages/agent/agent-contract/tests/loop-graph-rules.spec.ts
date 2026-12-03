import { describe, expect, it } from 'vitest'
import { at, conversing, fanning, problemsOf } from './loop-graph-samples.ts'

const straight = (nodes: Record<string, unknown>, vars: Record<string, unknown> = {}) => ({
  start: 'a',
  vars,
  nodes: { ...nodes, end: { kind: 'fail', reason: "'end'" } },
})
const choice = (...routes: unknown[]) => ({
  kind: 'choice',
  exits: { evaluated: routes.length === 1 ? routes[0] : routes },
})

describe('where a route may go', () => {
  it('refuses a route to a node that is not there', () => {
    const graph = conversing()
    graph['nodes']['act']['exits']['done']['to'] = 'nowhere'

    expect(problemsOf(graph)).toEqual([at('unknown-target', 'act', 'done')])
  })

  it('refuses a bound that goes, once used up, to a node that is not there', () => {
    const graph = conversing()
    graph['nodes']['model']['exits']['rejected']['back']['exhausted'] = 'nowhere'

    expect(problemsOf(graph)).toEqual([at('unknown-target', 'model', 'rejected')])
  })

  it('refuses a route in a sub-region to a node of the region around it', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['read']['exits']['failed']['to'] = 'finish'

    expect(problemsOf(graph)).toContainEqual(at('unknown-target', 'read', 'failed', ['each']))
  })
})

describe('which cycles a graph may have', () => {
  it('refuses a cycle none of whose routes has a bound', () => {
    expect(
      problemsOf(
        straight({ a: choice({ to: 'b' }), b: choice({ when: 'true', to: 'a' }, { to: 'end' }) }),
      ),
    ).toEqual([at('unbounded-cycle', 'b', 'evaluated')])
  })

  it('refuses a node that goes to itself without a bound', () => {
    expect(problemsOf(straight({ a: choice({ when: 'true', to: 'a' }, { to: 'end' }) }))).toEqual([
      at('unbounded-cycle', 'a', 'evaluated'),
    ])
  })

  it('accepts a cycle with one bounded route, whichever route of the cycle carries it', () => {
    expect(
      problemsOf(
        straight({
          a: choice({ to: 'b', back: 'budget' }),
          b: choice({ when: 'true', to: 'a' }, { to: 'end' }),
        }),
      ),
    ).toEqual([])
    expect(
      problemsOf(
        straight({
          a: choice({ to: 'b' }),
          b: choice({ when: 'true', to: 'a', back: { max: 2, exhausted: 'end' } }, { to: 'end' }),
        }),
      ),
    ).toEqual([])
  })

  it('refuses a bound that goes, once used up, back into its own cycle', () => {
    expect(
      problemsOf(
        straight({
          a: choice({ to: 'b' }),
          b: choice({ when: 'true', to: 'a', back: { max: 2, exhausted: 'a' } }, { to: 'end' }),
        }),
      ),
    ).toEqual([at('unbounded-cycle', 'b', 'evaluated')])
  })

  it('reports a cycle once, however many routes lead into it', () => {
    expect(
      problemsOf(
        straight({
          a: choice({ when: 'true', to: 'b' }, { to: 'c' }),
          b: choice({ to: 'd' }),
          c: choice({ to: 'd' }),
          d: choice({ when: 'true', to: 'd' }, { to: 'end' }),
        }),
      ),
    ).toEqual([at('unbounded-cycle', 'd', 'evaluated')])
  })

  it('names the maps on the way to a region two maps deep', () => {
    const graph = fanning()
    const inner = structuredClone(graph['nodes']['each'])
    inner['over'] = '[item]'
    inner['body']['nodes']['read']['exits']['failed']['to'] = 'read'
    graph['nodes']['each']['body']['vars']['results'] = []
    graph['nodes']['each']['body']['nodes']['ok'] = inner
    inner['exits']['done']['to'] = 'bad'

    expect(problemsOf(graph)).toEqual([at('unbounded-cycle', 'read', 'failed', ['each', 'ok'])])
  })

  it('refuses an unbounded cycle inside a sub-region', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['read']['exits']['failed']['to'] = 'read'

    expect(problemsOf(graph)).toEqual([at('unbounded-cycle', 'read', 'failed', ['each'])])
  })
})

describe('which nodes a graph may have', () => {
  it('refuses a node no route from the start reaches', () => {
    const graph = conversing()
    graph['nodes']['spare'] = { kind: 'fail', reason: "'x'" }

    expect(problemsOf(graph)).toEqual([at('unreachable', 'spare')])
  })

  it('counts where a used-up bound goes as reached', () => {
    const graph = conversing()
    graph['nodes']['spare'] = { kind: 'fail', reason: "'x'" }
    graph['nodes']['model']['exits']['rejected']['back']['exhausted'] = 'spare'

    expect(problemsOf(graph)).toEqual([])
  })
})

describe('what an expression may read and a route may set', () => {
  it('refuses an expression that cannot be read', () => {
    const graph = conversing()
    graph['nodes']['model']['exits']['reply'][0]['when'] = 'size('

    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'model', 'reply')])
  })

  it('refuses reading a name that is not a variable of the region', () => {
    const graph = conversing()
    graph['nodes']['model']['exits']['reply'][1]['when'] = "progress == 'continue'"

    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'model', 'reply')])
  })

  it('lets the answer be read only in the exits of the node it answers', () => {
    const graph = conversing()
    graph['nodes']['act']['actions'] = 'answer.actions'

    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'act')])
  })

  it('checks the expressions a route sets variables to', () => {
    const graph = conversing()
    graph['nodes']['take']['exits']['taken']['set']['progression'] = 'taken.progression'

    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'take', 'taken')])
  })

  it('refuses setting a variable the region does not declare', () => {
    const graph = conversing()
    graph['nodes']['take']['exits']['taken']['set']['seen'] = 'true'

    expect(problemsOf(graph)).toEqual([at('unknown-variable', 'take', 'taken')])
  })

  it('lets a sub-region read the variables around it, its item and its index, but set only its own', () => {
    const graph = fanning()
    const read = graph['nodes']['each']['body']['nodes']['read']
    read['arguments'] = "{'line': item, 'at': index, 'of': size(items)}"
    expect(problemsOf(graph)).toEqual([])

    read['exits']['result']['set'] = { results: '[answer]' }
    expect(problemsOf(graph)).toEqual([at('unknown-variable', 'read', 'result', ['each'])])
  })

  it('does not let the region around a map read the item or what the sub-region declares', () => {
    const graph = fanning()
    graph['nodes']['each']['exits']['done']['set']['results'] = '[got]'
    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'each', 'done')])

    graph['nodes']['each']['exits']['done']['set']['results'] = 'answer.results'
    graph['nodes']['each']['over'] = '[item]'
    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'each')])
  })

  it('lets a share return or raise without saying what', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['ok'] = { kind: 'return' }
    graph['nodes']['each']['body']['nodes']['bad'] = { kind: 'raise' }

    expect(problemsOf(graph)).toEqual([])
  })

  it('checks the reason a share raises', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['bad']['reason'] = 'answer'

    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'bad', null, ['each'])])
  })

  it('checks what a share returns or raises', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['ok']['value'] = 'answer'

    expect(problemsOf(graph)).toEqual([at('invalid-expression', 'ok', null, ['each'])])
  })
})
