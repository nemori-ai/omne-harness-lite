import { describe, expect, it } from 'vitest'
import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import type { ToolCommandDeclaration, ToolDefinition } from '@omne-harness/tool-contract'
import { commandStanding, type OfferedTool } from '@omne-harness/tool-host-local'
import { loadedFor, authorityFor, officialLayer } from './binding-values.ts'
import { adoption } from './coordinator-values.ts'

const LIMITS = {
  maxBytes: 4096,
  maxDepth: 16,
  maxItems: 64,
  maxMembers: 64,
  maxStringLength: 4096,
  maxNumberLength: 32,
} as const
const json = (value: unknown): JsonValue => {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  if (read.kind !== 'ok') throw new Error('not json')
  return read.value
}

const FIELDS = {
  type: 'object',
  description: 'Books a desk.',
  properties: {
    title: { type: 'string', description: 'What it is for.' },
    floor: { enum: ['one', 'two'] },
  },
  required: ['title', 'floor'],
}
const vocabulary = adoption('json-schema')
const loaded = loadedFor(authorityFor(officialLayer, 'desk'), 'digest-1', { commands: ['book'] })
if (loaded.definition.kind !== 'commands') throw new Error('commands')
const { definition: made } = loaded
const [base] = made.commands
if (base === undefined) throw new Error('no command')

const book = (schema: unknown, more: Partial<ToolCommandDeclaration> = {}) => ({
  ...base,
  parameters: {
    kind: 'declared' as const,
    value: { schema: json(schema), vocabulary, descriptions: [] },
  },
  release: { gate: 'invoke' },
  ...more,
})
const offering = (
  digest: string,
  commands: readonly ToolCommandDeclaration[],
  executor = adoption('executor'),
): OfferedTool => ({
  executor,
  definition: { ...made, adoption: adoption(digest), commands } as ToolDefinition,
})

const AS_IT_WAS = [book(FIELDS)]
const ACCEPTED = offering('first', AS_IT_WAS)
const standing = (now: OfferedTool) => commandStanding(ACCEPTED, now, 'book')

describe('the command a call was accepted for, in the tool as it is offered now', () => {
  it.each<[string, readonly ToolCommandDeclaration[]]>([
    ['another command came', [book(FIELDS), { ...base, name: 'wipe' }]],
    ['it is told of in other words', [book(FIELDS, { summary: 'Books one.' })]],
    [
      'its parameters are described in other words and in another order',
      [
        book({
          required: ['floor', 'title'],
          properties: {
            floor: { enum: ['two', 'one'], title: 'The floor' },
            title: { description: 'Why.', type: 'string' },
          },
          type: 'object',
        }),
      ],
    ],
    ['programs may call it now', [book(FIELDS, { program: { kind: 'open', unless: [] } })]],
    [
      'its card shows more of it',
      [book(FIELDS, { release: { gate: 'invoke', detail: { kind: 'desk@1', schema: json({}) } } })],
    ],
    ['it says outright that it is not read-only', [book(FIELDS, { readOnly: false })]],
  ])('stands where %s', (_what, commands) => {
    expect(standing(offering('next', commands))).toBe('stands')
  })

  it.each<[string, readonly ToolCommandDeclaration[]]>([
    [
      'takes one parameter of another type',
      [book({ ...FIELDS, properties: { ...FIELDS.properties, title: { type: 'number' } } })],
    ],
    // A parameter called `title` is no words about the schema.
    [
      'lost a parameter',
      [book({ ...FIELDS, properties: { floor: FIELDS.properties.floor }, required: ['floor'] })],
    ],
    ['requires less', [book({ ...FIELDS, required: ['title'] })]],
    ['reads its parameters itself', [book(FIELDS, { parameters: { kind: 'executor-owned' } })]],
    ['is under another gate', [book(FIELDS, { release: { gate: 'spend' } })]],
    ['is under no gate of its own', [{ ...book(FIELDS), release: { gate: null } }]],
    ['only reads now', [book(FIELDS, { readOnly: true })]],
    ['has a lasting effect now', [book(FIELDS, { consequence: 'lasting' })]],
  ])('changed where it %s', (_what, commands) => {
    expect(standing(offering('next', commands))).toBe('changed')
  })

  it('is gone where the tool is offered without it', () => {
    expect(standing(offering('next', [{ ...base, name: 'wipe' }]))).toBe('gone')
  })

  it('is changed under another executor, even where every word of the tool is the same', () => {
    expect(standing(offering('first', AS_IT_WAS, adoption('another')))).toBe('changed')
  })

  it('is not looked into where the tool is the one it was accepted in', () => {
    expect(standing(offering('first', []))).toBe('stands')
  })

  it('is the tool itself where it has no commands, and then only its own terms count', () => {
    const { definition } = loadedFor(authorityFor(officialLayer, 'desk'))
    if (definition.kind !== 'function') throw new Error('function')
    const executor = adoption('executor')
    const then = { executor, definition }
    const next = { ...definition, adoption: adoption('next') }
    const against = (now: ToolDefinition) =>
      commandStanding(then, { executor, definition: now }, null)
    expect(against({ ...next, description: 'In other words.' })).toBe('stands')
    expect(against({ ...next, consequence: 'grave' })).toBe('changed')
    expect(against({ ...next, readOnly: true })).toBe('changed')
    expect(against(offering('next', [book(FIELDS)]).definition)).toBe('gone')
  })
})
