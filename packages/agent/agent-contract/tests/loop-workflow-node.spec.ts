import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  loopFit,
  loopGraphDispatches,
  loopGraphGuide,
  loopLackText,
  loopNeeds,
  parseLoopGraph,
  withLoopFacts,
  type LoopData,
  type LoopStanding,
} from '@omne-harness/agent-contract'

// A workflow node runs a published workflow definition by its name (C309).

const leave = { to: 'end' }
const node = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'workflow',
  name: "'triage'",
  input: "'the eight items'",
  exits: { result: leave, failed: leave, withdrawn: leave, blocked: leave },
  ...over,
})
const graph = (run: Record<string, unknown>) =>
  ({
    start: 'run',
    vars: {},
    nodes: { run, end: { kind: 'finish', exits: { vetoed: { to: 'end', back: 'budget' } } } },
  }) as unknown as LoopData
const parsed = (data: LoopData) => {
  const read = parseLoopGraph(data, LOOP_DEFINITION_CATALOG)
  if (!('ok' in read)) throw new Error(JSON.stringify(read.failure))
  return read.ok
}

const standing = (over: Partial<LoopStanding> = {}): LoopStanding => ({
  default: null,
  scope: { kind: 'any' },
  tools: ['DynamicWorkflow'],
  definitions: { kind: 'any' },
  modelKinds: { kind: 'any' },
  workflows: { kind: 'any' },
  ...over,
})

describe('the workflow node of a loop graph', () => {
  it('names a workflow definition and its input, and leaves by its result, failed, withdrawn or blocked', () => {
    expect(parseLoopGraph(graph(node()), LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
    const lacking = graph(node({ exits: { result: leave, failed: leave, blocked: leave } }))
    expect(parseLoopGraph(lacking, LOOP_DEFINITION_CATALOG)).toHaveProperty('failure')
    for (const field of ['name', 'input']) {
      const rest = Object.fromEntries(Object.entries(node()).filter(([key]) => key !== field))
      expect(parseLoopGraph(graph(rest), LOOP_DEFINITION_CATALOG)).toHaveProperty('failure')
    }
  })

  it('may be written not to wait: then it leaves by backgrounded, failed or blocked', () => {
    const detached = node({
      detach: true,
      exits: { backgrounded: leave, failed: leave, blocked: leave },
    })
    expect(parseLoopGraph(graph(detached), LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
    expect(parseLoopGraph(graph(node({ detach: true })), LOOP_DEFINITION_CATALOG)).toHaveProperty(
      'failure',
    )
  })

  it('asks for the tool DynamicWorkflow and for the workflow definition it names, and makes its graph one that dispatches', () => {
    const read = parsed(graph(node()))
    expect(loopNeeds(read, LOOP_DEFINITION_CATALOG)).toEqual({
      tools: ['DynamicWorkflow'],
      definitions: [],
      modelKinds: [],
      workflows: ['triage'],
    })
    expect(loopGraphDispatches(read)).toBe(true)
  })

  it('has its line in the guide to writing a graph, with every way it ends', () => {
    const line = loopGraphGuide(LOOP_DEFINITION_CATALOG).find(text =>
      text.startsWith('- workflow ('),
    )
    expect(line).toBeDefined()
    for (const exit of ['result', 'failed', 'withdrawn', 'blocked']) expect(line).toContain(exit)
  })
})

describe('whether a loop fits when it names a workflow definition (AG-53)', () => {
  const needs = loopNeeds(parsed(graph(node())), LOOP_DEFINITION_CATALOG)

  it('lacks the workflow definition the facts of the moment do not list, and says which', () => {
    const facts = {
      found: [],
      definitions: { kind: 'any' },
      modelKinds: { kind: 'any' },
      workflows: { kind: 'listed', names: ['other'] },
    } as const
    const fit = loopFit('review', needs, withLoopFacts(standing(), facts))
    expect(fit).toMatchObject({ fits: false, lacks: [{ what: 'workflow', name: 'triage' }] })
    if (fit.fits) throw new Error('expected a lack')
    expect(fit.lacks.map(loopLackText)).toEqual(['no workflow definition named triage is given'])
  })

  it('fits when the facts list it', () => {
    const facts = {
      found: [],
      definitions: { kind: 'any' },
      modelKinds: { kind: 'any' },
      workflows: { kind: 'listed', names: ['triage'] },
    } as const
    expect(loopFit('review', needs, withLoopFacts(standing(), facts))).toMatchObject({ fits: true })
  })
})
