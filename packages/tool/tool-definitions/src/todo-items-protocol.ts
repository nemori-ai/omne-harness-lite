import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import { describedAdoption, given, type ParameterCodec } from '@omne-harness/tool-contract/provider'
import { argumentsReader, oneProblem, refused } from './argument-check.ts'
import { tree } from './protocol.ts'
import type { TodoAuthorCursor } from './todo-items-port.ts'

export const todoAdoption = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'todo-items-protocol',
  revision: '2',
  changes:
    'Bound Session Todo commands with exact parameters and JSON results; a page goes on from a revision and an item, and the call knows whose list it is.',
})
export const todoCommandNames = ['help', 'add', 'remove', 'mark_complete', 'list'] as const
export type TodoCommandName = (typeof todoCommandNames)[number]
export type TodoArguments =
  | Readonly<{ kind: 'help'; name?: string }>
  | Readonly<{ kind: 'add'; text: string }>
  | Readonly<{ kind: 'remove' | 'mark_complete'; item: string }>
  | Readonly<{ kind: 'list'; after: TodoAuthorCursor | null; limit: number }>

const text = { type: 'string', minLength: 1 }
const cursor = {
  type: 'object',
  additionalProperties: false,
  required: ['revision', 'after'],
  properties: { revision: text, after: text },
}
const definitions = {
  help: {
    summary: 'Read command usage.',
    required: [],
    properties: { name: { type: 'string', enum: todoCommandNames } },
    descriptions: [{ path: 'name', text: 'Command name. Omit for the complete menu.' }],
  },
  add: {
    summary: 'Add a pending item to the current Session.',
    required: ['text'],
    properties: { text: { type: 'string', minLength: 1, maxLength: 4096 } },
    descriptions: [
      {
        path: 'text',
        text: 'Nonblank text, at most 4096 UTF-8 bytes. Original text is preserved.',
      },
    ],
  },
  remove: {
    summary:
      'Remove an item from the visible list (changing text is two separate calls: add then remove).',
    required: ['item'],
    properties: { item: text },
    descriptions: [{ path: 'item', text: 'Stable item id from a Todo receipt or list.' }],
  },
  mark_complete: {
    summary: 'Mark an item completed. Completed items remain visible.',
    required: ['item'],
    properties: { item: text },
    descriptions: [{ path: 'item', text: 'Stable item id from a Todo receipt or list.' }],
  },
  list: {
    summary: 'Read a page of pending and completed items.',
    required: [],
    properties: {
      after: { anyOf: [cursor, { type: 'null' }] },
      limit: { type: 'integer', minimum: 1, maximum: 100, default: 50 },
    },
    descriptions: [
      {
        path: 'after',
        text: 'Complete cursor from the previous page. Omit or use null for the first page.',
      },
      { path: 'limit', text: 'Maximum items, from 1 through 100. Omit for 50.' },
    ],
  },
} satisfies Record<
  TodoCommandName,
  {
    summary: string
    required: readonly string[]
    properties: object
    descriptions: readonly { path: string; text: string }[]
  }
>

export function todoCommand(name: TodoCommandName): {
  name: TodoCommandName
  summary: string
  parameters: ParameterContract
} {
  const definition = definitions[name]
  const parameters: ParameterContract = {
    vocabulary: todoAdoption,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      required: definition.required,
      properties: definition.properties,
    }),
    descriptions: definition.descriptions,
  }
  return { name, summary: definition.summary, parameters }
}
const LIMITS = {
  maxBytes: 1048576,
  maxDepth: 12,
  maxItems: 128,
  maxMembers: 32,
  maxStringLength: 1048576,
  maxNumberLength: 32,
}
const TEXT_MAX_BYTES = 4096
type Fields = Readonly<{
  name?: string
  text?: string
  item?: string
  after?: TodoAuthorCursor | null
  limit?: number
}>
type Parsed = ReturnType<ParameterCodec<TodoArguments>['parse']>

function added(text: string): Parsed {
  const bytes = Buffer.byteLength(text)
  if (text.trim() !== '' && bytes <= TEXT_MAX_BYTES) return succeed({ kind: 'add', text })
  return fail(
    refused(
      bytes > TEXT_MAX_BYTES
        ? oneProblem(
            'text',
            `${String(bytes)} bytes`,
            `it takes at most ${String(TEXT_MAX_BYTES)} bytes`,
          )
        : oneProblem('text', given(text), 'it must not be blank'),
    ),
  )
}

/** The schema of the command held already, so a required field is there. */
function typed(name: TodoCommandName, fields: Fields): Parsed {
  switch (name) {
    case 'help':
      return succeed({ kind: 'help', ...(fields.name === undefined ? {} : { name: fields.name }) })
    case 'add':
      return added(fields.text ?? '')
    case 'remove':
    case 'mark_complete':
      return succeed({ kind: name, item: fields.item ?? '' })
    case 'list':
      return succeed({ kind: 'list', after: fields.after ?? null, limit: fields.limit ?? 50 })
  }
}
export function todoParameterCodec(name: TodoCommandName): ParameterCodec<TodoArguments> {
  const { required, properties } = definitions[name]
  const read = argumentsReader(LIMITS, {
    type: 'object',
    additionalProperties: false,
    required,
    properties,
  })
  return {
    adoption: todoAdoption,
    parse(input) {
      const answer = read(input)
      return 'failure' in answer ? answer : typed(name, answer.ok.plain as Fields)
    },
  }
}
