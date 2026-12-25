import { describe, expect, it } from 'vitest'
import { capabilityId, type PortraitBlockOf, type PortraitText } from '@omne-harness/assets'
import { writeJsonText } from '@omne-harness/json-text'
import {
  commandGatesOf,
  describeCommandCallRejection,
  toolDeclarationOf,
  type ToolDefinition,
} from '@omne-harness/tool-contract'
import { commandGuide, toolUsageOf } from '@omne-harness/tool-contract/provider'
import { createFilesAuthor, drawToolPortrait, toolPortrait } from '@omne-harness/tool-definitions'
import { presentInspection, presentSearch } from '../src/tools-presentation.ts'
import { filesFixture } from './fixtures/files.ts'
import { value } from './run-author.ts'

const ADOPTION = { owner: 'test', name: 'Files', revision: '1', digest: 'sha256:files' }

function files(): Extract<ToolDefinition, { kind: 'commands' }> {
  const { facts } = value(createFilesAuthor(filesFixture().config))
  return {
    ...facts,
    ...facts.implements,
    adoption: ADOPTION,
    name: 'Files',
    requiredCapabilities: [],
    programmable: true,
  } as unknown as Extract<ToolDefinition, { kind: 'commands' }>
}

function weather(): Extract<ToolDefinition, { kind: 'function' }> {
  const table = files()
  const read = table.commands[0]!
  if (read.parameters.kind !== 'declared') throw new Error('declared')
  return {
    adoption: { ...ADOPTION, name: 'Weather' },
    name: 'Weather',
    description: 'Tells the weather of a city.',
    requiredCapabilities: [],
    backgroundAllowed: false,
    declarations: table.declarations,
    kind: 'function',
    parameters: read.parameters.value,
    returns: read.returns,
    readOnly: true,
  }
}

type Block = PortraitBlockOf<PortraitText>
const textOf = (result: ReturnType<typeof presentSearch>) =>
  result.content.map(block => (block.kind === 'text' ? block.text : '')).join('')
const section = (portrait: ReturnType<typeof drawToolPortrait>, id: string) =>
  portrait.sections.find(one => one.id === id)!
const footprints = (blocks: readonly Block[], moment: string) =>
  blocks.flatMap(block =>
    block.kind === 'footprint' && block.moment === moment ? block.texts.map(t => t.text) : [],
  )

describe('the portrait of a tool', () => {
  const definition = files()
  const carriers = [
    { agent: 'coding', resident: true },
    { agent: 'review', resident: false },
  ]
  const portrait = drawToolPortrait({ definition, fromSource: false, ungated: [], carriers })

  it('leads with the description the model is given, and stands on commands and carriers', () => {
    expect(portrait.lead).toEqual({
      caption: '给模型的说明',
      text: { name: 'description', text: definition.description },
    })
    const writes = definition.commands.filter(command => command.readOnly !== true).length
    expect(portrait.standing).toEqual([
      { kind: 'text', text: '常驻在 1 个智能体' },
      { kind: 'text', text: `${definition.commands.length} 个命令` },
      { kind: 'caution', text: `其中 ${writes} 个会改动东西` },
    ])
  })

  it('does not say that the commands of a source change things: a source cannot say which only read', () => {
    const given = drawToolPortrait({ definition, fromSource: true, ungated: [], carriers })
    expect(given.standing).not.toContainEqual(expect.objectContaining({ kind: 'caution' }))
    const table = section(given, 'commands').blocks[0]
    if (table?.kind !== 'rows') throw new Error('rows')
    expect(table.rows.map(row => row.cells[2])).toEqual(
      definition.commands.map(command => [
        { kind: 'text', text: command.readOnly === true ? '只读' : '没有说明' },
      ]),
    )
  })

  it('names who carries it, as links to those agents', () => {
    const overview = section(portrait, 'overview').blocks[0]
    if (overview?.kind !== 'facts') throw new Error('facts')
    expect(overview.facts.slice(0, 2)).toEqual([
      {
        name: '常驻在',
        value: [
          { kind: 'asset', category: 'AgentDefinition', name: 'coding', state: { kind: 'held' } },
        ],
      },
      {
        name: '引用但不常驻',
        value: [
          { kind: 'asset', category: 'AgentDefinition', name: 'review', state: { kind: 'held' } },
        ],
      },
    ])
  })

  it('gives every round the declaration the request is built from, word for word', () => {
    const declared = toolDeclarationOf(definition)
    expect(footprints(section(portrait, 'agent').blocks, 'every-round')).toEqual([
      declared.name,
      declared.description,
      writeJsonText(declared.argumentsSchema),
    ])
  })

  it('gives discovery what Tools says of it in a search and an inspection', () => {
    const available = {
      kind: 'available',
      definition,
      executor: ADOPTION,
      layer: { kind: 'official' },
    } as const
    expect(footprints(section(portrait, 'agent').blocks, 'discovery')).toEqual([
      textOf(presentSearch({ entries: [{ ...available, resident: false }], next: null }, false)),
      textOf(presentInspection({ ...available, usage: null })),
    ])
  })

  it('gives use the usage help gives, and errors the receipts a wrong call gets', () => {
    const blocks = section(portrait, 'agent').blocks
    expect(footprints(blocks, 'use')[0]).toBe(commandGuide(definition))
    expect(footprints(blocks, 'error')).toEqual([
      describeCommandCallRejection(definition, { kind: 'not-object' }),
      describeCommandCallRejection(definition, { kind: 'command-missing' }),
      describeCommandCallRejection(definition, { kind: 'command-unknown', command: 'nope' }),
    ])
  })

  it('lists each command with what it does, whether it changes things, its gate and its detail', () => {
    const table = section(portrait, 'commands').blocks[0]
    if (table?.kind !== 'rows') throw new Error('rows')
    expect(table.rows.map(row => row.cells[0])).toEqual(
      definition.commands.map(command => [{ kind: 'code', text: command.name }]),
    )
    const first = definition.commands[0]!
    const gates = commandGatesOf(definition, first.name, [])
    expect(table.rows[0]!.cells[3]).toEqual(
      gates.map(gate =>
        gate.kind === 'gate'
          ? { kind: 'setting', item: gate.gate.id, text: gate.gate.title }
          : { kind: 'text', text: '不设关口' },
      ),
    )
    const usage = toolUsageOf(definition, first.name)
    if (typeof usage === 'string') throw new Error(usage)
    const detail = table.rows[0]!.detail
    expect(footprints(detail, 'use')).toEqual([commandGuide(definition, first.name)])
    expect(footprints(detail, 'discovery')).toEqual([
      textOf(
        presentInspection({
          kind: 'available',
          definition,
          executor: ADOPTION,
          layer: { kind: 'official' },
          usage,
        }),
      ),
    ])
  })

  it('says who carries it cannot be read now, and draws the rest', () => {
    const blind = drawToolPortrait({
      definition,
      fromSource: false,
      ungated: [],
      carriers: undefined,
    })
    expect(section(blind, 'overview').blocks).toContainEqual({
      kind: 'gap',
      says: '现在读不出哪些智能体带着它。',
    })
    expect(section(blind, 'commands')).toBeDefined()
  })

  it('a function: one row, its inspection with its usage, and no fixed receipt', () => {
    const fn = weather()
    const drawn = drawToolPortrait({ definition: fn, fromSource: false, ungated: [], carriers: [] })
    const table = section(drawn, 'commands').blocks[0]
    if (table?.kind !== 'rows') throw new Error('rows')
    expect(table.rows).toHaveLength(1)
    const usage = toolUsageOf(fn, null)
    if (typeof usage === 'string') throw new Error(usage)
    expect(footprints(section(drawn, 'agent').blocks, 'discovery')[1]).toBe(
      textOf(
        presentInspection({
          kind: 'available',
          definition: fn,
          executor: fn.adoption,
          layer: { kind: 'official' },
          usage,
        }),
      ),
    )
    expect(footprints(section(drawn, 'agent').blocks, 'error')).toEqual([])
  })
})

describe('the portrait a tool category gives', () => {
  const shell = (() => {
    const made = capabilityId('tool', 'Files')
    if (!made.ok) throw new Error('id')
    return made.id
  })()

  it('asks for the definition and who carries it as the tenant asking, and draws them', async () => {
    const asked: string[] = []
    const portrait = toolPortrait({
      definitionOf: async (tenant, name) => {
        asked.push(`${tenant}:${name}`)
        return { definition: files(), fromSource: false }
      },
      ungated: () => [],
      carriersOf: async () => [],
    })
    const answer = await portrait.of({ tenant: 't1', capability: shell })
    expect(asked).toEqual(['t1:Files'])
    expect(answer.kind).toBe('drawn')
  })

  it('answers unavailable when the definition cannot be read now', async () => {
    const portrait = toolPortrait({
      definitionOf: async () => undefined,
      ungated: () => [],
      carriersOf: async () => [],
    })
    expect((await portrait.of({ tenant: 't1', capability: shell })).kind).toBe('unavailable')
  })
})
