import { describe, expect, it } from 'vitest'
import { commandMenu, unmetConditions, type ToolDefinition } from '@omne-harness/tool-contract'
import { defineCommandTool, judgeToolDefinition } from '@omne-harness/tool-contract/provider'
import { commandsDefinition, declaration, functionDefinition } from './tool-values.ts'
import { ordinaryOperation } from './call-conditions-values.ts'

type Commands = Extract<ToolDefinition, { kind: 'commands' }>

// `read` needs nothing, `ask` needs a person who answers, `tell` a person and a channel.
function conditioned(): Commands {
  const base = commandsDefinition()
  if (base.kind !== 'commands') throw new Error('commands')
  const [first] = base.commands
  if (first === undefined) throw new Error('a command')
  return {
    ...base,
    commands: [
      { ...first, name: 'read' },
      { ...first, name: 'ask', conditions: ['person-answers'] },
      { ...first, name: 'tell', conditions: ['person-present', 'channel-open'] },
    ],
  }
}

const held = (...names: string[]): ReadonlySet<string> => new Set(names)
describe('the conditions a command declares (TL-62)', () => {
  it('are part of the definition: a judged definition keeps them', () => {
    const judged = judgeToolDefinition(conditioned())
    if (!('ok' in judged)) throw new Error(JSON.stringify(judged))
    expect(judged.ok).toEqual(conditioned())
  })

  it.each([
    ['an empty list', []],
    ['a name that is not a condition name', ['Person Present']],
    ['a name twice', ['person-present', 'person-present']],
    ['a value that is not a list', 'person-present'],
  ])('refuses %s', (_name, conditions) => {
    const base = conditioned()
    const broken = {
      ...base,
      commands: base.commands.map(command =>
        command.name === 'ask' ? { ...command, conditions } : command,
      ),
    }
    expect(judgeToolDefinition(broken)).toMatchObject({
      failure: { field: expect.stringContaining('conditions') },
    })
  })

  it('come from the registration of the author, command by command', () => {
    const implemented = defineCommandTool({
      encoding: 'wrapped',
      implementation: declaration(),
      commands: {
        read: { summary: 'Read.', operation: ordinaryOperation() },
        ask: { summary: 'Ask.', operation: ordinaryOperation(), conditions: ['person-answers'] },
      },
    })
    if (!('ok' in implemented)) throw new Error(JSON.stringify(implemented))
    const shape = implemented.ok.facts.implements
    if (shape.kind !== 'commands') throw new Error('commands')
    expect(shape.commands.map(command => command.conditions)).toEqual([
      undefined,
      ['person-answers'],
    ])
  })
})

describe('accepting a call reads the conditions its command declares', () => {
  // Rows: what holds. Columns: what each call lacks.
  it.each([
    [held(), { read: [], ask: ['person-answers'], tell: ['person-present', 'channel-open'] }],
    [held('person-answers'), { read: [], ask: [], tell: ['person-present', 'channel-open'] }],
    [held('person-present'), { read: [], ask: ['person-answers'], tell: ['channel-open'] }],
    [held('person-present', 'person-answers', 'channel-open'), { read: [], ask: [], tell: [] }],
    [
      held('something-unknown'),
      { read: [], ask: ['person-answers'], tell: ['person-present', 'channel-open'] },
    ],
  ] as const)('when %o holds', (holding, lacks) => {
    const definition = conditioned()
    for (const [command, missing] of Object.entries(lacks))
      expect(unmetConditions(definition, command, holding), command).toEqual(missing)
  })

  it('leaves what the model is given alone: the menu holds every command, whatever holds', () => {
    const menu = commandMenu(conditioned())
    expect(menu).toContain('read ')
    expect(menu).toMatch(/\bask\b/u)
    expect(menu).toMatch(/\btell\b/u)
    expect(JSON.stringify(conditioned())).not.toContain('"held"')
  })

  it('lacks nothing for a command the tool does not have: the call is refused elsewhere', () => {
    expect(unmetConditions(conditioned(), 'nothing', held())).toEqual([])
    expect(unmetConditions(conditioned(), null, held())).toEqual([])
  })

  it('reads the conditions of a function tool from the tool', () => {
    const plain = functionDefinition()
    expect(unmetConditions(plain, null, held())).toEqual([])
    const gated = { ...plain, conditions: ['person-present'] } as ToolDefinition
    expect(judgeToolDefinition(gated)).toEqual({ ok: gated })
    expect(unmetConditions(gated, null, held())).toEqual(['person-present'])
    expect(unmetConditions(gated, null, held('person-present'))).toEqual([])
  })
})
