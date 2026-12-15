import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type {
  InspectArguments,
  ParameterContract,
  SearchArguments,
  ToolForwardIntent,
  ToolsReadArguments,
} from '@omne-harness/tool-contract'
import {
  createDefaultParameterCodec,
  decodeToolInvocationRef,
  describedAdoption,
  type ParameterCodec,
} from '@omne-harness/tool-contract/provider'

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
          description:
            'true: only the tools a program run by Code can call now, each with its functions.',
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
      'Invoke one current lawful nonresident target by name, command, and arguments object (pass secret-ref: tokens verbatim as strings; secret-ref: tokens are valid during the current turn only). Resident tools require direct calls. A pending response is not completion.',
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
const invalid = () => fail({ kind: 'invalid' as const, reason: 'invalid-tools-parameters' })
const text = (value: JsonValue | undefined, empty = false) =>
  value?.kind === 'string' && (empty || value.value.length > 0) ? value.value : undefined
const nullableText = (value: JsonValue | undefined) => (value?.kind === 'null' ? null : text(value))

function fields(value: JsonValue, required: readonly string[], optional: readonly string[] = []) {
  if (value.kind !== 'object') return null
  const map = new Map(value.entries.map(entry => [entry.key, entry.value]))
  return required.some(key => !map.has(key)) ||
    [...map.keys()].some(key => !required.includes(key) && !optional.includes(key))
    ? null
    : map
}

function isFixedReadKind(kind: string | undefined): kind is 'result' | 'body' | 'attachment' {
  return kind === 'result' || kind === 'body' || kind === 'attachment'
}

function parseSlotRead(
  kind: string | undefined,
  reference: string,
  after: string | null,
): Outcome<ParsedToolsCommand, { kind: 'invalid'; reason: string }> {
  if ((kind !== 'invocation' && kind !== 'forwarding') || after !== null) return invalid()
  const decoded = decodeToolInvocationRef(reference)
  return 'failure' in decoded
    ? invalid()
    : succeed({ kind: 'read_result', arguments: { kind, reference: decoded.ok, after: null } })
}

function parseRead(
  value: JsonValue,
): Outcome<ParsedToolsCommand, { kind: 'invalid'; reason: string }> {
  const map = fields(value, ['kind', 'reference'], ['after'])
  if (map === null) return invalid()
  const kind = text(map.get('kind')),
    reference = text(map.get('reference')),
    after = map.has('after') ? nullableText(map.get('after')) : null
  if (reference === undefined || after === undefined) return invalid()
  if (isFixedReadKind(kind))
    return succeed({ kind: 'read_result', arguments: { kind, reference, after } })
  return parseSlotRead(kind, reference, after)
}

const NO_ARGUMENTS: JsonValue = Object.freeze({ kind: 'object', entries: Object.freeze([]) })

/** How many tools a search reads when it gives no limit. */
const SEARCH_PAGE = 10

function pageSize(count: JsonValue | undefined): number | undefined {
  const limit = count?.kind === 'number' ? Number(count.lexeme) : NaN
  return Number.isSafeInteger(limit) && limit >= 1 ? limit : undefined
}

function narrowing(value: JsonValue | undefined): { programmable?: true } | undefined {
  if (value === undefined) return {}
  if (value.kind !== 'boolean') return undefined
  return value.value ? { programmable: true } : {}
}

function parseSearch(
  value: JsonValue,
): Outcome<ParsedToolsCommand, { kind: 'invalid'; reason: string }> {
  const map = fields(value, ['query'], ['after', 'limit', 'programmable'])
  if (map === null) return invalid()
  const query = text(map.get('query'), true),
    after = map.has('after') ? nullableText(map.get('after')) : null,
    limit = map.has('limit') ? pageSize(map.get('limit')) : SEARCH_PAGE,
    only = narrowing(map.get('programmable'))
  return query === undefined || after === undefined || limit === undefined || only === undefined
    ? invalid()
    : succeed({ kind: 'search', arguments: { query, after, limit, ...only } })
}

function parseHelp(
  value: JsonValue,
): Outcome<ParsedToolsCommand, { kind: 'invalid'; reason: string }> {
  const map = fields(value, [], ['command'])
  if (map === null || (map.has('command') && text(map.get('command')) === undefined))
    return invalid()
  return succeed({ kind: 'help', command: text(map.get('command')) ?? null })
}

function parseTargetCommand(
  name: 'inspect' | 'execute',
  value: JsonValue,
): Outcome<ParsedToolsCommand, { kind: 'invalid'; reason: string }> {
  const map = fields(value, ['name'], name === 'inspect' ? ['command'] : ['command', 'arguments'])
  if (map === null) return invalid()
  const target = text(map.get('name')),
    command = map.has('command') ? nullableText(map.get('command')) : null
  if (target === undefined || command === undefined) return invalid()
  if (name === 'inspect') return succeed({ kind: 'inspect', arguments: { name: target, command } })
  const args = map.get('arguments') ?? NO_ARGUMENTS
  return succeed({ kind: 'execute', arguments: { name: target, command, arguments: args } })
}

function parseCommand(
  name: ToolsCommandName,
  value: JsonValue,
): Outcome<ParsedToolsCommand, { kind: 'invalid'; reason: string }> {
  if (name === 'read_result') return parseRead(value)
  if (name === 'help') return parseHelp(value)
  if (name === 'search') return parseSearch(value)
  return parseTargetCommand(name, value)
}

export function toolsParameterCodec(name: ToolsCommandName): ParameterCodec<ParsedToolsCommand> {
  const base = createDefaultParameterCodec(toolsArgumentLimits)
  if ('failure' in base) throw new TypeError('Invalid Tools argument budget')
  return {
    adoption: toolsProtocol,
    parse(input) {
      const parsed = base.ok.parse(input)
      return 'failure' in parsed ? parsed : parseCommand(name, parsed.ok)
    },
  }
}
