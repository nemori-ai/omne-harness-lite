import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  InspectArguments,
  ParameterContract,
  SearchArguments,
  ToolForwardIntent,
  ToolsReadArguments,
} from '@omne-harness/tool-contract'
import {
  decodeToolInvocationRef,
  describedAdoption,
  given,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

import {
  argumentsReader,
  oneProblem,
  refused,
  type ArgumentsRefusal,
  type ReadArguments,
} from './argument-check.ts'

export const toolsProtocol = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'Tools.protocol',
  revision: '1',
})
export const toolsArgumentLimits = {
  maxBytes: 65536,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 256,
  maxStringLength: 32768,
  maxNumberLength: 64,
}
const string = { type: 'string', minLength: 1 }
const nullableString = { anyOf: [string, { type: 'null' }] }
const object = (properties: object, required: readonly string[]) => ({
  type: 'object',
  additionalProperties: false,
  properties,
  required,
})

export const toolsCommands = [
  {
    name: 'help',
    summary: 'List commands or show the exact schema of one command.',
    schema: object({ command: string }, []),
  },
  {
    name: 'search',
    summary:
      'Search current lawful nonresident tools with BM25. limit left out reads 10. Copy next into after to continue. programmable=true lists instead the tools a program can call, the tools in your list too, with their functions.',
    schema: object(
      {
        query: { type: 'string' },
        after: nullableString,
        limit: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        programmable: {
          type: 'boolean',
          description: 'true: only the tools a program can call now, each with its functions.',
        },
      },
      ['query'],
    ),
  },
  {
    name: 'inspect',
    summary:
      'Inspect a tool overview (omit command) or one command with its parameter and return schemas. The overview lists functions a program can call.',
    schema: object({ name: string, command: nullableString }, ['name']),
  },
  {
    name: 'execute',
    summary:
      'Invoke one current lawful nonresident target by name, command, and arguments object (pass secret-ref: tokens verbatim as strings; secret-ref: tokens are valid during the current turn only). Put intent beside command, outside params: one line saying why you make the call. A target command that can run in the background is refused without it. Resident tools require direct calls. A pending response is not completion.',
    schema: object(
      { name: string, command: nullableString, arguments: { type: 'object', default: {} } },
      ['name'],
    ),
  },
  {
    name: 'read_result',
    summary:
      'Read a stored result, offloaded text body, or attachment by its kind and reference (pass after to continue paging), or query an invocation or forwarding slot.',
    schema: {
      oneOf: ['result', 'body', 'attachment', 'invocation', 'forwarding'].map(kind =>
        object(
          {
            kind: { const: kind },
            reference: string,
            after:
              kind === 'result' || kind === 'body' || kind === 'attachment'
                ? nullableString
                : { type: 'null' },
          },
          ['kind', 'reference'],
        ),
      ),
    },
  },
] as const
export type ToolsCommandName = (typeof toolsCommands)[number]['name']
export type ParsedToolsCommand =
  | Readonly<{ kind: 'help'; command: string | null }>
  | Readonly<{ kind: 'search'; arguments: SearchArguments }>
  | Readonly<{ kind: 'inspect'; arguments: InspectArguments }>
  | Readonly<{ kind: 'execute'; arguments: ToolForwardIntent }>
  | Readonly<{ kind: 'read_result'; arguments: ToolsReadArguments }>

export function toolsParameterContract(command: (typeof toolsCommands)[number]): ParameterContract {
  const parsed = readJsonText(JSON.stringify(command.schema), toolsArgumentLimits)
  if (parsed.kind !== 'ok') throw new TypeError('Tools schema is not bounded JSON')
  return { schema: parsed.value, vocabulary: toolsProtocol, descriptions: [] }
}
const REFERENCE_KINDS = ['result', 'body', 'attachment', 'invocation', 'forwarding'] as const
type ReadKind = (typeof REFERENCE_KINDS)[number]
/** How many tools a search reads when it gives no limit. */
const SEARCH_PAGE = 10
const NO_ARGUMENTS: JsonValue = Object.freeze({ kind: 'object', entries: Object.freeze([]) })

type Fields = Readonly<{
  command?: string | null
  name?: string
  query?: string
  after?: string | null
  limit?: number
  programmable?: boolean
  kind?: ReadKind
  reference?: string
}>
type Parsed = ReturnType<ParameterCodec<ParsedToolsCommand>['parse']>

const wrong = (at: string, got: unknown, takes: string) =>
  fail(refused(oneProblem(at, given(got), takes)))

const STORED: Readonly<Record<string, ReadKind>> = {
  tr1: 'result',
  tb1: 'body',
  ta1: 'attachment',
}
/** The first part of a reference tells what it refers to, so a reference of another kind names its own. */
function notASlot(kind: ReadKind, reference: string): string {
  const [prefix = ''] = reference.split('.')
  const stored = STORED[prefix]
  if (stored !== undefined) return `it refers to a stored ${stored}: read it with kind "${stored}"`
  if (prefix === 'tc1') return 'it is where a page goes on: give it as after'
  return `it is no reference of kind "${kind}"; copy it whole from the answer that gave it`
}

function parsedRead({ kind = 'result', reference = '', after = null }: Fields): Parsed {
  if (kind === 'result' || kind === 'body' || kind === 'attachment')
    return succeed({ kind: 'read_result', arguments: { kind, reference, after } })
  if (after !== null)
    return wrong('after', after, `it does not go with kind "${kind}"; leave it out`)
  const decoded = decodeToolInvocationRef(reference)
  return 'failure' in decoded
    ? wrong('reference', reference, notASlot(kind, reference))
    : succeed({ kind: 'read_result', arguments: { kind, reference: decoded.ok, after } })
}

const argumentsIn = (value: JsonValue): JsonValue =>
  (value.kind === 'object'
    ? value.entries.find(entry => entry.key === 'arguments')?.value
    : undefined) ?? NO_ARGUMENTS

/** The schema of the command held already, so a required field is there. */
function typed(name: ToolsCommandName, { json, plain }: ReadArguments): Parsed {
  const fields = plain as Fields
  const { command = null, name: target = '', query = '', after = null } = fields
  switch (name) {
    case 'help':
      return succeed({ kind: 'help', command })
    case 'search': {
      const only = fields.programmable === true ? { programmable: true as const } : {}
      const limit = fields.limit ?? SEARCH_PAGE
      return succeed({ kind: 'search', arguments: { query, after, limit, ...only } })
    }
    case 'inspect':
      return succeed({ kind: 'inspect', arguments: { name: target, command } })
    case 'execute':
      return succeed({
        kind: 'execute',
        arguments: { name: target, command, arguments: argumentsIn(json) },
      })
    case 'read_result':
      return parsedRead(fields)
  }
}

/** The one field of another place that a call is likely to give here: its own line is beside the command. */
function misplaced({ kind, problems }: ArgumentsRefusal): ArgumentsRefusal {
  const [first, ...rest] = problems.map(problem =>
    problem.at === 'intent'
      ? { ...problem, takes: 'it goes beside command, outside params; move it there' }
      : problem,
  )
  return first === undefined ? { kind, reason: '', problems } : refused([first, ...rest], kind)
}

/** The kinds of read_result share their fields, so one flat schema tells each fault where it is. */
const READ_SCHEMA = object(
  { kind: { enum: REFERENCE_KINDS }, reference: string, after: nullableString },
  ['kind', 'reference'],
)
export function toolsParameterCodec(name: ToolsCommandName): ParameterCodec<ParsedToolsCommand> {
  const command = toolsCommands.find(one => one.name === name)
  if (command === undefined) throw new TypeError(`Tools has no command ${name}`)
  const read = argumentsReader(
    toolsArgumentLimits,
    name === 'read_result' ? READ_SCHEMA : command.schema,
  )
  return {
    adoption: toolsProtocol,
    parse(input) {
      const answer = read(input)
      return 'failure' in answer ? fail(misplaced(answer.failure)) : typed(name, answer.ok)
    },
  }
}
