import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import {
  LOOP_DEFINITION_CATALOG,
  definitionLoopStanding,
  loopFit,
  loopGraphNeeds,
  loopLackMayPass,
  loopLackText,
  loopNeeds,
  withLoopFacts,
  type LoopData,
  type LoopNeeds,
  type LoopNodeCatalog,
  type LoopStanding,
} from '@omne-harness/agent-contract'
import { conversing, fanning, graphOf } from './loop-graph-samples.ts'

const NOTHING: LoopNeeds = { tools: [], definitions: [], modelKinds: [], workflows: [] }
const literal = (accepts: z.ZodType) => ({ form: 'literal' as const, required: false, accepts })

const standing = (over: Partial<LoopStanding> = {}): LoopStanding => ({
  default: null,
  scope: { kind: 'any' },
  tools: ['read_file', 'Agents'],
  definitions: { kind: 'listed', names: ['reviewer'] },
  modelKinds: { kind: 'listed', kinds: ['llm', 'decisions'] },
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

  it('a node that calls a model by its name asks for a model of its kind: each its own (C207)', () => {
    const calling = (node: Record<string, unknown>) => {
      const graph = fanning()
      const read = graph['nodes']['each']['body']['nodes']['read']
      const outcomes = node['outcomes'] as string[]
      const exits = Object.fromEntries(
        outcomes.map(outcome => [outcome, read['exits'][outcome] ?? read['exits']['result']]),
      )
      const { outcomes: _listed, ...written } = node
      graph['nodes']['each']['body']['nodes']['read'] = { ...written, exits }
      return loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG)
    }
    const ends = ['failed', 'blocked']
    expect(
      calling({ kind: 'chat', model: "'m'", prompt: "'p'", outcomes: ['reply', ...ends] }),
    ).toEqual({ ...NOTHING, modelKinds: ['llm'] })
    expect(
      calling({
        kind: 'decide',
        model: "'d'",
        state: "'s'",
        instructions: "'i'",
        options: { yes: null, no: null },
        outcomes: ['yes', 'no', 'refused', ...ends],
      }),
    ).toEqual({ ...NOTHING, modelKinds: ['decisions'] })
    expect(
      calling({
        kind: 'decide',
        state: "'s'",
        instructions: "'i'",
        options: { yes: null, no: null },
        outcomes: ['yes', 'no', 'refused', ...ends],
      }),
    ).toEqual(NOTHING)
    expect(
      calling({ kind: 'generate', model: "'g'", parameters: '{}', outcomes: ['made', ...ends] }),
    ).toEqual({ ...NOTHING, modelKinds: ['generation'] })
    expect(
      calling({ kind: 'embed', model: "'e'", items: '[]', outcomes: ['placed', ...ends] }),
    ).toEqual({ ...NOTHING, modelKinds: ['embedding'] })
    expect(
      calling({
        kind: 'rerank',
        model: "'r'",
        query: "'q'",
        documents: '[]',
        outcomes: ['ranked', ...ends],
      }),
    ).toEqual({ ...NOTHING, modelKinds: ['rerank'] })
  })

  it('an agent node that spawns asks for no definition; one that writes its model asks for a chat model (C106)', () => {
    const agent = (node: Record<string, unknown>) => {
      const graph = fanning()
      const exits = { report: { to: 'ok' }, failed: { to: 'bad' } }
      const ends = { withdrawn: { to: 'bad' }, blocked: { to: 'bad' } }
      const read = { kind: 'agent', instruction: "'fix it'", ...node, exits: { ...exits, ...ends } }
      graph['nodes']['each']['body']['nodes']['read'] = read
      return loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG)
    }
    expect(agent({ mode: 'spawn' })).toEqual({ ...NOTHING, tools: ['Agents'] })
    expect(agent({ mode: 'spawn', model: "'fast'", effort: "'high'" })).toEqual({
      ...NOTHING,
      tools: ['Agents'],
      modelKinds: ['llm'],
    })
    expect(agent({ agent: "'coder'", model: "item == 1 ? 'a' : 'b'" })).toEqual({
      ...NOTHING,
      tools: ['Agents'],
      definitions: ['coder'],
    })
  })

  it('a select_loop node asks for the tool Loops, whatever loop it names (C107)', () => {
    const graph = fanning()
    const ends = ['selected', 'refused', 'blocked', 'unavailable', 'unknown']
    graph['nodes']['each']['body']['nodes']['read'] = {
      kind: 'select_loop',
      loop: 'item == 1 ? "a" : "planner"',
      exits: Object.fromEntries(ends.map(end => [end, { to: end === 'selected' ? 'ok' : 'bad' }])),
    }
    expect(loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG)).toEqual({
      ...NOTHING,
      tools: ['Loops'],
    })
  })

  it('a code node asks for the tool Code, wherever it stands, though it names no tool (C206)', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['read'] = {
      kind: 'code',
      program: 'return input.line * 2',
      input: "{'line': item}",
      exits: graph['nodes']['each']['body']['nodes']['read']['exits'],
    }
    expect(loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG)).toEqual({
      ...NOTHING,
      tools: ['Code'],
    })
    expect(
      loopFit('doubling', loopGraphNeeds(graph, LOOP_DEFINITION_CATALOG), standing()).fits,
    ).toBe(false)
    expect(
      loopFit('doubling', loopGraphNeeds(graph, LOOP_DEFINITION_CATALOG), standing()),
    ).toMatchObject({
      lacks: [{ what: 'tool', name: 'Code' }],
    })
    const given = standing({ tools: ['Code'] })
    expect(loopFit('doubling', loopGraphNeeds(graph, LOOP_DEFINITION_CATALOG), given)).toEqual({
      fits: true,
    })
  })

  it('a constant that is not text names nothing', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['read']['name'] = '1 + 1'
    expect(loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG)).toEqual(NOTHING)
  })

  it('a field written as a literal names what it says, and a field the node does not write names nothing', () => {
    const graph = fanning()
    const body = graph['nodes']['each']['body']['nodes']
    body['read']['exits']['result'] = { set: { got: 'answer' }, to: 'review' }
    body['review'] = {
      kind: 'extend',
      point: 'review',
      side: 'before',
      object: '{"text": "a draft"}',
      exits: { passed: { to: 'ok' }, vetoed: { to: 'bad' } },
    }
    const catalog: LoopNodeCatalog = {
      ...LOOP_DEFINITION_CATALOG,
      extend: {
        ...LOOP_DEFINITION_CATALOG.extend,
        uses: [
          { of: 'workflow', field: 'point' },
          { of: 'definition', field: 'absent' },
        ],
      },
    }
    expect(loopNeeds(graphOf(graph, catalog), catalog)).toEqual({
      ...NOTHING,
      tools: ['read_file'],
      workflows: ['review'],
    })
  })

  it('a name that could come from the data is not asked for, even when its expression can be worked out without it', () => {
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['read']['name'] = "true || item == 1 ? 'a' : 'b'"
    expect(loopNeeds(graphOf(graph), LOOP_DEFINITION_CATALOG)).toEqual(NOTHING)
  })

  it('a literal that is not text names nothing', () => {
    const catalog: LoopNodeCatalog = {
      ...LOOP_DEFINITION_CATALOG,
      tool: {
        ...LOOP_DEFINITION_CATALOG.tool,
        fields: { ...LOOP_DEFINITION_CATALOG.tool.fields, times: literal(z.number()) },
        uses: [{ of: 'tool', field: 'times' }],
      },
    }
    const graph = fanning()
    graph['nodes']['each']['body']['nodes']['read']['times'] = 2
    expect(loopNeeds(graphOf(graph, catalog), catalog)).toEqual(NOTHING)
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
      standing({ definitions: { kind: 'listed', names: [] } }),
      { fits: false, lacks: [{ what: 'definition', name: 'reviewer' }] },
    ],
    [
      'a kind of model has no choice now',
      standing({ modelKinds: { kind: 'listed', kinds: ['decisions'] } }),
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
      standing({
        scope: { kind: 'listed', names: [] },
        tools: [],
        modelKinds: { kind: 'listed', kinds: [] },
      }),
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
    const empty = { kind: 'listed', names: [] } as const
    const nothing = standing({
      tools: [],
      definitions: empty,
      modelKinds: { kind: 'listed', kinds: [] },
      workflows: empty,
    })
    expect(loopFit('bare', NOTHING, nothing)).toEqual({ fits: true })
  })

  it('what only the moment can say is not missed where the standing leaves it open', () => {
    const open = standing({ definitions: { kind: 'any' }, modelKinds: { kind: 'any' } })
    expect(
      loopFit('careful', { ...needs, definitions: ['anyone'], modelKinds: ['live'] }, open),
    ).toEqual({ fits: true })
  })
})

describe('whether the graph of a loop definition fits a definition', () => {
  const empty = { kind: 'listed', names: [] } as const
  const givesNothing = standing({
    tools: [],
    definitions: empty,
    modelKinds: { kind: 'listed', kinds: [] },
    workflows: empty,
  })
  const broken = { start: 'nowhere', vars: {}, nodes: {} } as unknown as LoopData

  it('a graph that passes the check is asked what it uses', () => {
    expect(
      loopFit('reads', loopGraphNeeds(fanning(), LOOP_DEFINITION_CATALOG), givesNothing),
    ).toEqual({
      fits: false,
      lacks: [{ what: 'tool', name: 'read_file' }],
    })
    expect(
      loopFit('reads', loopGraphNeeds(fanning(), LOOP_DEFINITION_CATALOG), standing()),
    ).toEqual({
      fits: true,
    })
  })

  it('a graph that does not pass the check asks for nothing: the decider refuses it, not this judgment', () => {
    expect(
      loopFit('broken', loopGraphNeeds(broken, LOOP_DEFINITION_CATALOG), givesNothing),
    ).toEqual({
      fits: true,
    })
  })

  it('a graph that does not pass the check is still held to the scope the definition writes', () => {
    const scoped = standing({ scope: { kind: 'listed', names: ['other'] } })
    expect(loopFit('broken', loopGraphNeeds(broken, LOOP_DEFINITION_CATALOG), scoped)).toEqual({
      fits: false,
      lacks: [{ what: 'scope', loop: 'broken' }],
    })
  })
})

describe('how a definition stands to loops by what it writes', () => {
  const references = [
    { capability: { category: 'tool', name: 'Files' }, resident: true },
    { capability: { category: 'skill', name: 'review' } },
    { capability: { category: 'tool', name: 'Agents' } },
  ]

  it('names no default and allows any loop when it writes neither; its tools are the ones it references', () => {
    expect(definitionLoopStanding({ references })).toEqual({
      default: null,
      scope: { kind: 'any' },
      tools: ['Files', 'Agents'],
      definitions: { kind: 'any' },
      modelKinds: { kind: 'any' },
      workflows: { kind: 'any' },
    })
  })

  it('carries the default and the scope it writes', () => {
    const written = { references, defaultLoop: 'careful', allowedLoops: ['careful', 'default'] }
    expect(definitionLoopStanding(written)).toMatchObject({
      default: 'careful',
      scope: { kind: 'listed', names: ['careful', 'default'] },
    })
  })
  it('AG-57: gives the tools it references and, only when it references Tools, those Tools finds now', () => {
    const facts = {
      definitions: { kind: 'any' },
      modelKinds: { kind: 'any' },
      workflows: { kind: 'any' },
    } as const
    const tool = (name: string) => ({ capability: { category: 'tool', name } })
    const names = ['Files', 'Loops', 'Tools']
    for (const referenced of [[], ['Files'], ['Tools'], ['Files', 'Tools']])
      for (const found of [[], ['Loops'], ['Files', 'Loops']]) {
        const standing = definitionLoopStanding({ references: referenced.map(tool) })
        const given = withLoopFacts(standing, { ...facts, found })
        for (const name of names) {
          const needs = { tools: [name], definitions: [], modelKinds: [], workflows: [] }
          const reaches =
            referenced.includes(name) || (referenced.includes('Tools') && found.includes(name))
          expect([referenced, found, name, loopFit('any', needs, given).fits]).toEqual([
            referenced,
            found,
            name,
            reaches,
          ])
        }
      }
  })

  it('takes what the moment gives in place of what it left open, and keeps all it writes itself (AG-53)', () => {
    const written = definitionLoopStanding({ references, defaultLoop: 'careful' })
    const given = {
      found: [],
      definitions: { kind: 'listed', names: ['helper'] },
      modelKinds: { kind: 'listed', kinds: ['llm'] },
      workflows: { kind: 'listed', names: ['triage'] },
    } as const
    const { found: _found, ...open } = given
    expect(withLoopFacts(written, given)).toEqual({ ...written, ...open })
    const asks = {
      tools: [],
      definitions: ['helper', 'ghost'],
      modelKinds: ['llm', 'decisions'],
      workflows: [],
    } as const
    expect(loopFit('careful', asks, withLoopFacts(written, given))).toEqual({
      fits: false,
      lacks: [
        { what: 'definition', name: 'ghost' },
        { what: 'model-kind', kind: 'decisions' },
      ],
    })
  })
})

describe('whether what is missing may be there later with nothing changed', () => {
  const tool = { what: 'tool', name: 'mcp__notes__find' } as const
  it.each([
    [
      'a tool, where the definition has `Tools`: a source that starts again lists it later',
      tool,
      ['Tools'],
      true,
    ],
    [
      'a tool, where the definition has not: what a definition writes stays',
      tool,
      ['Agents'],
      false,
    ],
    ['anything else', { what: 'definition', name: 'helper' }, ['Tools'], false],
  ] as const)('%s', (_case, lack, tools, may) => {
    expect(loopLackMayPass(lack, { tools })).toBe(may)
  })
})

describe('saying what is missing', () => {
  it.each([
    [{ what: 'scope', loop: 'careful' }, 'the definition does not allow the loop careful'],
    [{ what: 'tool', name: 'read_file' }, 'the definition references no tool named read_file'],
    [
      { what: 'definition', name: 'reviewer' },
      'no Agent definition named reviewer can be dispatched to now',
    ],
    [{ what: 'workflow', name: 'nightly' }, 'no workflow definition named nightly is given'],
    [{ what: 'model-kind', kind: 'llm' }, 'no llm model can be chosen now'],
  ] as const)('%o', (lack, text) => {
    expect(loopLackText(lack)).toBe(text)
  })
})
