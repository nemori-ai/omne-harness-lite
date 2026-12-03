import { describe, expect, it } from 'vitest'
import { LOOP_DEFINITION_CATALOG, parseLoopGraph, type LoopData } from '../src/index.ts'
import { graphLoops, reactLoop, straightLoop } from '../src/testing.ts'

const checked = (graph: LoopData) => parseLoopGraph(graph, LOOP_DEFINITION_CATALOG)

describe('the graphs a test writes with the testing entry', () => {
  it.each([
    [
      'a walk through every kind of step',
      straightLoop(
        [
          'take',
          'model',
          'act',
          'compact',
          ['tool', 'read_file', { path: 'README.md' }],
          ['extend', 'review', { text: 'draft' }],
          ['extend', 'seen', {}, 'after'],
        ],
        { finish: 'read' },
      ),
    ],
    ['a walk that ends with no reply', straightLoop(['take'])],
    ['a walk that fails', straightLoop(['take', 'model'], { fail: 'gave up' })],
    ['the ReAct loop', reactLoop()],
    ['the ReAct loop that hands what act answered to the point heard', reactLoop({ hear: 'act' })],
    [
      'the ReAct loop that compacts, hears every answer, and reads a file before it ends',
      reactLoop({
        compaction: true,
        hear: 'all',
        after: [['tool', 'read_file', { path: 'README.md' }]],
        finish: 'read',
      }),
    ],
    [
      'a walk that acts only what a reply proposed, and hears it',
      straightLoop([
        'take',
        'hear',
        'model',
        'hear',
        ['if-actions', 'act', 'hear'],
        'take',
        'hear',
      ]),
    ],
    [
      'the ReAct loop that compacts and says a reply',
      reactLoop({ compaction: true, finish: 'done' }),
    ],
  ] as const)('pass the check: %s', (_, graph) => {
    expect(checked(graph)).toHaveProperty('ok')
  })

  it('writes the plain values a step takes as expressions of those values', () => {
    const graph = straightLoop([['tool', 'read_file', { path: "it's" }]], {
      finish: 'a "quoted" reply',
    })

    expect(graph).toMatchObject({
      start: 'step_1',
      nodes: {
        step_1: { kind: 'tool', name: '"read_file"', arguments: '{"path":"it\'s"}' },
        end: { kind: 'finish', reply: '"a \\"quoted\\" reply"' },
      },
    })
  })

  it('resolves a loop by its name to its graph, and a session chooses one', async () => {
    const loops = graphLoops<string>({ reader: reactLoop() })
    const access = { principal: 'p', tenant: 't' as never }

    expect(await loops.definitions.resolve({ ...access, name: 'reader' })).toMatchObject({
      ok: { name: 'reader', version: '1', definition: { graph: reactLoop() } },
    })
    expect(await loops.definitions.resolve({ ...access, name: 'other' })).toHaveProperty('failure')
    const asking = { ...access, execution: 'e' as never }
    expect(await loops.selection.read(asking)).toEqual({ ok: { kind: 'none' } })
    loops.choose('reader')
    expect(await loops.selection.read(asking)).toEqual({ ok: { kind: 'named', name: 'reader' } })
  })
})
