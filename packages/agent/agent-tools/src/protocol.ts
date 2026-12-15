import { z } from 'zod'
import { readJsonText, writeJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract } from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

export const loopsAdoption = describedAdoption({
  owner: '@omne-harness/agent-tools',
  name: 'loops-protocol',
  revision: '1',
  changes:
    'One declaration with the command named in the call; use and clear are the commands that change.',
})
const vocabulary = describedAdoption({
  owner: '@omne-harness/agent-tools',
  name: 'json-schema',
  revision: '2020-12',
  dialect: 'https://json-schema.org/draft/2020-12/schema',
})
const limits = {
  maxBytes: 65_536,
  maxDepth: 8,
  maxItems: 64,
  maxMembers: 16,
  maxStringLength: 4096,
  maxNumberLength: 32,
}

export function tree(value: unknown): JsonValue {
  const read = readJsonText(JSON.stringify(value), limits)
  if (read.kind !== 'ok') throw new TypeError('Loops protocol JSON is not bounded')
  return read.value
}

/** The name of the built-in loop: `/loop default` and `use` select it like any other; no loop definition is named so. */
export const BUILT_IN = 'default'

export const loopsCommandNames = ['help', 'list', 'show', 'current', 'use', 'clear'] as const
export type LoopsCommandName = (typeof loopsCommandNames)[number]
export type LoopsArguments =
  | Readonly<{ kind: 'help'; name?: string }>
  | Readonly<{ kind: 'list' }>
  | Readonly<{ kind: 'show'; name: string }>
  | Readonly<{ kind: 'current' }>
  | Readonly<{ kind: 'use'; name: string }>
  | Readonly<{ kind: 'clear' }>

const name = z.string().min(1).max(128)
const PARSERS = {
  help: z.strictObject({ name: z.enum(loopsCommandNames).optional() }),
  list: z.strictObject({}),
  show: z.strictObject({ name }),
  current: z.strictObject({}),
  use: z.strictObject({ name }),
  clear: z.strictObject({}),
} as const

type Params<N extends LoopsCommandName> = z.infer<(typeof PARSERS)[N]>
const BUILD: { readonly [N in LoopsCommandName]: (params: Params<N>) => LoopsArguments } = {
  help: params =>
    params.name === undefined ? { kind: 'help' } : { kind: 'help', name: params.name },
  list: () => ({ kind: 'list' }),
  show: params => ({ kind: 'show', name: params.name }),
  current: () => ({ kind: 'current' }),
  use: params => ({ kind: 'use', name: params.name }),
  clear: () => ({ kind: 'clear' }),
}

type Command = Readonly<{
  name: LoopsCommandName
  summary: string
  properties: Readonly<Record<string, unknown>>
  required: readonly string[]
  descriptions: Readonly<Record<string, string>>
}>
const text = { type: 'string' }

export const loopsCommands: readonly Command[] = [
  {
    name: 'help',
    summary: 'Read command usage.',
    properties: { name: { type: 'string', enum: loopsCommandNames } },
    required: [],
    descriptions: { name: 'Command name. Omit for the complete menu.' },
  },
  {
    name: 'list',
    summary: 'List the loop definitions this user can select.',
    properties: {},
    required: [],
    descriptions: {},
  },
  {
    name: 'show',
    summary: 'One loop definition: what it does and the points it declares.',
    properties: { name: text },
    required: ['name'],
    descriptions: { name: 'A loop definition name, as list gives it.' },
  },
  {
    name: 'current',
    summary: 'The loop this session runs on; default is the built-in one.',
    properties: {},
    required: [],
    descriptions: {},
  },
  {
    name: 'use',
    summary:
      'Select a loop by name (or "default") directly for subsequent runs of this session; validates existence and fit with this Agent definition and leaves this run unchanged.',
    properties: { name: text },
    required: ['name'],
    descriptions: { name: `A loop definition name, or ${BUILT_IN} for the built-in loop.` },
  },
  {
    name: 'clear',
    summary:
      'Clear the selection: the next runs of this session take the loop of its Agent definition; this run keeps its own.',
    properties: {},
    required: [],
    descriptions: {},
  },
]

function commandNamed(command: LoopsCommandName): Command {
  const found = loopsCommands.find(candidate => candidate.name === command)
  if (found === undefined) throw new TypeError(`Loops has no command ${command}`)
  return found
}

export function loopsContract(command: LoopsCommandName): ParameterContract {
  const found = commandNamed(command)
  return {
    schema: tree({
      type: 'object',
      additionalProperties: false,
      properties: found.properties,
      required: found.required,
    }),
    vocabulary,
    descriptions: Object.entries(found.descriptions).map(([path, line]) => ({ path, text: line })),
  }
}

const strictJson = createDefaultParameterCodec(limits)

/** Parses one command's params: unknown fields, missing fields and bad values are invalid. */
export function loopsParameterCodec(command: LoopsCommandName): ParameterCodec<LoopsArguments> {
  if ('failure' in strictJson) throw new TypeError(strictJson.failure.reason)
  const base = strictJson.ok
  return {
    adoption: loopsAdoption,
    parse(input) {
      const read = base.parse(input)
      if ('failure' in read) return read
      const params = PARSERS[command].safeParse(JSON.parse(writeJsonText(read.ok)))
      if (!params.success) {
        const issue = params.error.issues[0]
        const at = issue?.path.join('.') ?? ''
        return fail({
          kind: 'invalid',
          reason: `${at === '' ? '' : `${at}: `}${issue?.message ?? 'invalid'}`,
        })
      }
      return succeed((BUILD[command] as (params: unknown) => LoopsArguments)(params.data))
    },
  }
}
