import { describe, expect, it } from 'vitest'
import { LIVE_LOOP_NAME, isLiveLoop, liveLoopDispatches } from '@omne-harness/agent-contract'
import { conversing, fanning, graphOf } from './loop-graph-samples.ts'

const opening = {
  kind: 'live_open',
  model: "'voice'",
  instructions: "'talk'",
  exits: { opened: { to: 'ok' }, failed: { to: 'bad' }, blocked: { to: 'bad' } },
}
const asking = (loop: string | undefined) => ({
  kind: 'agent',
  agent: "'helper'",
  instruction: "'go'",
  ...(loop === undefined ? {} : { loop }),
  exits: {
    report: { to: 'ok' },
    failed: { to: 'bad' },
    withdrawn: { to: 'bad' },
    blocked: { to: 'bad' },
  },
})

/** The fanning sample with these nodes in the body of its map, each going on to the next. */
function fanned(nodes: Record<string, Record<string, any>>) {
  const graph = fanning()
  const body = graph['nodes']['each']['body']
  const names = Object.keys(nodes)
  const chained = Object.fromEntries(
    names.map((name, at) => {
      const next = names[at + 1] ?? 'ok'
      const exits = Object.fromEntries(
        Object.entries(nodes[name]!['exits']).map(([end, exit]) => [
          end,
          (exit as { to: string }).to === 'ok' ? { to: next } : exit,
        ]),
      )
      return [name, { ...nodes[name], exits }]
    }),
  )
  body['nodes'] = { ...chained, ok: body['nodes']['ok'], bad: body['nodes']['bad'] }
  body['start'] = names[0]
  return graphOf(graph)
}

describe('a live loop is one that opens a live call (C108, AG-66)', () => {
  it('a graph with a live_open node is live, also inside a map', () => {
    expect(isLiveLoop(fanned({ open: opening }))).toBe(true)
  })

  it('a graph without one is not', () => {
    expect(isLiveLoop(graphOf(conversing()))).toBe(false)
    expect(isLiveLoop(graphOf(fanning()))).toBe(false)
    expect(isLiveLoop(fanned({ ask: asking("'live'") }))).toBe(false)
  })

  it('the official live loop is named live', () => {
    expect(LIVE_LOOP_NAME).toBe('live')
  })
})

describe('the loops a live loop dispatches to by a name it writes', () => {
  it('are the written names of its agent nodes, by node', () => {
    const graph = fanned({
      open: opening,
      one: asking("'live'"),
      two: asking("'talk' + 'ing'"),
      three: asking(undefined),
      four: asking("item == 1 ? 'a' : 'b'"),
      five: asking("'plain'"),
    })
    expect(liveLoopDispatches(graph)).toEqual([
      { node: 'one', loop: 'live' },
      { node: 'two', loop: 'talking' },
      { node: 'five', loop: 'plain' },
    ])
  })

  it('are none for a loop that is not live', () => {
    expect(liveLoopDispatches(fanned({ one: asking("'live'") }))).toEqual([])
  })
})
