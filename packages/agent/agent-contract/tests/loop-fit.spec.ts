import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  loopFit,
  loopNeeds,
  type LoopNeeds,
  type LoopNodeCatalog,
  type LoopStanding,
} from '@omne-harness/agent-contract'
import { conversing, fanning, graphOf } from './loop-graph-samples.ts'

const NOTHING: LoopNeeds = { tools: [], definitions: [], modelKinds: [], workflows: [] }

const standing = (over: Partial<LoopStanding> = {}): LoopStanding => ({
  default: null,
  scope: { kind: 'any' },
  tools: ['read_file', 'Agents'],
  definitions: ['reviewer'],
  modelKinds: ['llm', 'decisions'],
  workflows: { kind: 'any' },
  ...over,
})

describe('what a loop asks of the definition it runs for', () => {
  it('a conversing loop asks for a chat model and nothing else', () => {
    expect(loopNeeds(graphOf(conversing()), LOOP_DEFINITION_CATALOG)).toEqual({
      ...NOTHING,
      modelKinds: ['llm'],
    })
  })

  it('a tool a node names is asked for, wherever the node stands', () => {
    expect(loopNeeds(graphOf(fanning()), LOOP_DEFINITION_CATALOG)).toEqual({
      ...NOTHING,
      tools: ['read_file'],
    })
  })

  it('a tool whose name comes from the data is not asked for here: it is judged when the call is issued', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['read']['name'] = "item == 1 ? 'a' : 'b'"
    expect(loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG)).toEqual(NOTHING)
  })

  it('each name is asked for once, in order of name', () => {
    const graph = fanning()
    const body = graph['nodes']['each']['body']['nodes']
    body['again'] = { ...body['read'], name: "'another'" }
    body['read']['exits']['result'] = { set: { got: 'answer' }, to: 'again' }
    body['twice'] = { ...body['read'], name: "'another'" }
    body['again']['exits'] = {
      result: { to: 'twice' },
      failed: { to: 'bad' },
      blocked: { to: 'bad' },
    }
    body['twice']['exits'] = { result: { to: 'ok' }, failed: { to: 'bad' }, blocked: { to: 'bad' } }
    expect(loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG).tools).toEqual([
      'another',
      'read_file',
    ])
  })

  it('reads what a kind of node uses from the catalog it is given, not from the name of the kind', () => {
    const catalog: LoopNodeCatalog = {
      ...LOOP_DEFINITION_CATALOG,
      tool: {
        ...LOOP_DEFINITION_CATALOG.tool,
        uses: [
          { of: 'tool', name: 'Agents' },
          { of: 'definition', field: 'name' },
          { of: 'model', kind: 'decisions' },
          { of: 'workflow', field: 'name' },
        ],
      },
    }
    expect(loopNeeds(graphOf(fanning(), catalog), catalog)).toEqual({
      tools: ['Agents'],
      definitions: ['read_file'],
      modelKinds: ['decisions'],
      workflows: ['read_file'],
    })
  })
})

describe('whether a loop fits a definition', () => {
  const needs: LoopNeeds = {
    tools: ['read_file'],
    definitions: ['reviewer'],
    modelKinds: ['llm'],
    workflows: ['nightly'],
  }

  it.each([
    ['everything is given and no scope is written', standing(), { fits: true }],
    [
      'the scope lists it',
      standing({ scope: { kind: 'listed', names: ['careful', 'other'] } }),
      { fits: true },
    ],
    [
      'a tool is not among those the definition references',
      standing({ tools: ['Agents'] }),
      { fits: false, lacks: [{ what: 'tool', name: 'read_file' }] },
    ],
    [
      'an Agent definition it dispatches is not visible',
      standing({ definitions: [] }),
      { fits: false, lacks: [{ what: 'definition', name: 'reviewer' }] },
    ],
    [
      'a kind of model has no choice now',
      standing({ modelKinds: ['decisions'] }),
      { fits: false, lacks: [{ what: 'model-kind', kind: 'llm' }] },
    ],
    [
      'a workflow definition is not given',
      standing({ workflows: { kind: 'listed', names: [] } }),
      { fits: false, lacks: [{ what: 'workflow', name: 'nightly' }] },
    ],
    [
      'the scope is written and does not list it',
      standing({ scope: { kind: 'listed', names: ['other'] } }),
      { fits: false, lacks: [{ what: 'scope', loop: 'careful' }] },
    ],
    [
      'several things are missing: every one is said, the scope first',
      standing({ scope: { kind: 'listed', names: [] }, tools: [], modelKinds: [] }),
      {
        fits: false,
        lacks: [
          { what: 'scope', loop: 'careful' },
          { what: 'tool', name: 'read_file' },
          { what: 'model-kind', kind: 'llm' },
        ],
      },
    ],
  ])('%s', (_case, given, answer) => {
    expect(loopFit('careful', needs, given)).toEqual(answer)
  })

  it('a loop that asks for nothing fits a definition that gives nothing', () => {
    expect(
      loopFit(
        'bare',
        NOTHING,
        standing({
          tools: [],
          definitions: [],
          modelKinds: [],
          workflows: { kind: 'listed', names: [] },
        }),
      ),
    ).toEqual({ fits: true })
  })
})
