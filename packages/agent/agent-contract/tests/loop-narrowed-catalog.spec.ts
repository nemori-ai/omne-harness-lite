import { describe, expect, it } from 'vitest'
import {
  LOOP_DEFINITION_CATALOG,
  loopDefinitionCategoryDisplay,
  loopGraphDispatches,
  loopGraphGuide,
  narrowLoopCatalog,
  parseLoopGraph,
  type LoopData,
} from '@omne-harness/agent-contract'

const KINDS = ['take', 'tool', 'agent', 'finish', 'fail']
const narrowed = narrowLoopCatalog(LOOP_DEFINITION_CATALOG, {
  kinds: KINDS,
  without: ['wait', 'detach'],
  required: { finish: ['reply'] },
})
const graph = (nodes: Readonly<Record<string, LoopData>>, start = 'take') =>
  ({ start, vars: {}, nodes }) as LoopData
const take = { kind: 'take', exits: { taken: { to: 'read' } } }
const read = {
  kind: 'tool',
  name: "'Files'",
  exits: { result: { to: 'end' }, failed: { to: 'end' }, blocked: { to: 'end' } },
}
const end = { kind: 'finish', reply: "'done'", exits: { vetoed: { to: 'end', back: 'budget' } } }
const { reply: _reply, ...silent } = end

describe('a catalog cut down to some kinds of node and without some fields', () => {
  it('keeps the kinds it names, in the order they are named, and none else', () => {
    expect(Object.keys(narrowed)).toEqual(KINDS)
  })

  it('checks a graph of those kinds as the whole catalog does', () => {
    expect(parseLoopGraph(graph({ take, read, end }), narrowed)).toHaveProperty('ok')
  })

  it.each([
    ['a kind it does not keep', { take, read: { kind: 'model', exits: {} }, end }],
    [
      'a field it goes without',
      {
        take: { ...take, wait: true, exits: { taken: { to: 'read' }, nobody: { to: 'end' } } },
        read,
        end,
      },
    ],
    [
      'the other field it goes without',
      {
        take,
        read: {
          ...read,
          detach: true,
          exits: { backgrounded: { to: 'end' }, failed: { to: 'end' }, blocked: { to: 'end' } },
        },
        end,
      },
    ],
    ['no value for a field it makes required', { take, read, end: silent }],
    [
      'a field it goes without, with the exits of a node that has none',
      { take: { ...take, wait: true }, read, end },
    ],
    [
      'the other field it goes without, the same way',
      { take, read: { ...read, detach: true }, end },
    ],
  ])('refuses a graph with %s', (_name, nodes) => {
    expect(parseLoopGraph(graph(nodes), narrowed)).toHaveProperty('failure')
  })

  it('takes the same graphs with those fields under the whole catalog', () => {
    for (const nodes of [
      {
        take: { ...take, wait: true, exits: { taken: { to: 'read' }, nobody: { to: 'end' } } },
        read,
        end,
      },
      {
        take,
        read: {
          ...read,
          detach: true,
          exits: { backgrounded: { to: 'end' }, failed: { to: 'end' }, blocked: { to: 'end' } },
        },
        end,
      },
    ])
      expect(parseLoopGraph(graph(nodes), LOOP_DEFINITION_CATALOG)).toHaveProperty('ok')
  })

  it('drops the variants the fields it goes without would choose', () => {
    expect(narrowed['take']?.variants).toEqual([])
    expect(narrowed['tool']?.variants).toEqual([])
  })

  it('leaves the catalog it cuts down as it was', () => {
    expect(LOOP_DEFINITION_CATALOG['finish']?.fields['reply']).toMatchObject({ required: false })
    expect(
      parseLoopGraph(graph({ take, read, end: silent }), LOOP_DEFINITION_CATALOG),
    ).toHaveProperty('ok')
  })

  it('refuses to require a field its kind does not have', () => {
    expect(() =>
      narrowLoopCatalog(LOOP_DEFINITION_CATALOG, {
        kinds: ['finish'],
        without: [],
        required: { finish: ['answer'] },
      }),
    ).toThrow(/answer/u)
  })

  it('refuses to keep a kind the catalog does not have', () => {
    expect(() =>
      narrowLoopCatalog(LOOP_DEFINITION_CATALOG, { kinds: ['nope'], without: [], required: {} }),
    ).toThrow(/nope/u)
  })
})

describe('whether a graph sends work to another session', () => {
  const agent = {
    kind: 'agent',
    agent: "'helper'",
    instruction: "'go'",
    exits: {
      report: { to: 'end' },
      failed: { to: 'end' },
      withdrawn: { to: 'end' },
      blocked: { to: 'end' },
    },
  }
  const checked = (nodes: Readonly<Record<string, LoopData>>) => {
    const parsed = parseLoopGraph(graph(nodes), LOOP_DEFINITION_CATALOG)
    if (!('ok' in parsed)) throw new Error(JSON.stringify(parsed.failure))
    return parsed.ok
  }

  it('does when an agent node stands anywhere in it, in a map body too', () => {
    expect(
      loopGraphDispatches(
        checked({ take: { ...take, exits: { taken: { to: 'ask' } } }, ask: agent, end }),
      ),
    ).toBe(true)
    const fan = {
      kind: 'map',
      over: '[1, 2]',
      join: 'settle',
      limit: null,
      body: {
        start: 'ask',
        vars: {},
        nodes: {
          ask: {
            ...agent,
            exits: {
              report: { to: 'done' },
              failed: { to: 'done' },
              withdrawn: { to: 'done' },
              blocked: { to: 'done' },
            },
          },
          done: { kind: 'return', value: 'item' },
        },
      },
      exits: { done: { to: 'end' } },
    }
    expect(
      loopGraphDispatches(
        checked({ take: { ...take, exits: { taken: { to: 'fan' } } }, fan, end }),
      ),
    ).toBe(true)
  })

  it('does not when it only calls tools and models', () => {
    expect(loopGraphDispatches(checked({ take, read, end }))).toBe(false)
  })
})

describe('the guide to writing a graph, for a catalog', () => {
  it('lists the kinds of node of that catalog only', () => {
    const guide = loopGraphGuide(narrowed).join('\n')
    expect(guide).toContain('- take (')
    expect(guide).not.toContain('- model (')
  })

  it('gives the full per-kind prose served on demand via places of the loop definition category', () => {
    const places = loopDefinitionCategoryDisplay.places ?? {}
    const full = loopGraphGuide(LOOP_DEFINITION_CATALOG).join('\n')
    for (const kind of Object.keys(LOOP_DEFINITION_CATALOG)) {
      expect(places[kind], kind).toBeDefined()
      expect(full).toContain(places[kind] as string)
    }
  })
})
