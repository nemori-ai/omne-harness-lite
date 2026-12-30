import { describe, expect, it } from 'vitest'
import { LOOP_DEFINITION_CATALOG, withStepModels } from '@omne-harness/agent-contract'

const GRAPH = {
  start: 'take',
  nodes: {
    take: { kind: 'take' },
    sort: { kind: 'chat', model: "'author/small'", prompt: "'sort'" },
    each: {
      kind: 'map',
      over: 'items',
      body: {
        start: 'dig',
        nodes: { dig: { kind: 'agent', agent: "'reader'", instruction: 'item', effort: "'high'" } },
      },
    },
    pick: { kind: 'decide', model: "'author/judge'", state: 'items' },
  },
}
const set = (models: Parameters<typeof withStepModels>[2]) =>
  withStepModels(LOOP_DEFINITION_CATALOG, GRAPH, models)

describe('the models a caller names for the steps of a published workflow (#2805)', () => {
  it('stand in place of those the author wrote, also inside a map, and leave everything else as it was', () => {
    const made = set({
      sort: { effort: 'low' },
      'each.dig': { model: 'mine/"big"', effort: 'max' },
    })
    const { nodes } = GRAPH
    const { body } = nodes.each
    expect(made).toEqual({
      graph: {
        ...GRAPH,
        nodes: {
          ...nodes,
          sort: { ...nodes.sort, reasoningEffort: '"low"' },
          each: {
            ...nodes.each,
            body: {
              ...body,
              nodes: { dig: { ...body.nodes.dig, model: '"mine/\\"big\\""', effort: '"max"' } },
            },
          },
        },
      },
    })
    expect(set({})).toEqual({ graph: GRAPH })
  })

  it('are refused for a step that is not there or takes none, naming those that do', () => {
    expect(set({ dig: { model: 'm' }, take: { model: 'm' }, pick: { effort: 'low' } })).toEqual({
      problems: [
        'models.dig: no step of that name takes a model; those that do: sort (chat), each.dig (agent), pick (decide)',
        'models.take: no step of that name takes a model; those that do: sort (chat), each.dig (agent), pick (decide)',
        'models.pick: a decide step takes no effort',
      ],
    })
  })
})
