import { callFailureText, type CallFailure } from './call-failure.ts'
import {
  readJsonText,
  writeJsonText,
  type JsonEntry,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import type { ToolArguments, ToolCommandDeclaration, ToolDefinition } from './definitions.ts'
import { declaredReturnGuide } from './return-description.ts'

export const COMMAND_CALL_ENCODINGS = ['wrapped', 'flat'] as const
export type CommandCallEncoding = (typeof COMMAND_CALL_ENCODINGS)[number]

export const COMMAND_FIELD = 'command'
export const PARAMS_FIELD = 'params'
export const INTENT_FIELD = 'intent'
/** The upper bound of an intent in UTF-8 bytes. */
export const INTENT_MAX_BYTES = 256

type JsonObject = Extract<JsonValue, { kind: 'object' }>
export type CommandTable = Pick<
  Extract<ToolDefinition, { kind: 'commands' }>,
  'name' | 'encoding' | 'commands' | 'guide'
>
/** What decoding needs from a command tool: the encoding, which commands may run in the background, and the fields each declares. */
export type CommandShape = Readonly<{
  encoding: CommandCallEncoding
  commands: readonly Pick<ToolCommandDeclaration, 'name' | 'background' | 'parameters'>[]
}>
/** A decoded call. The intent only names the call; the author receives the params alone. */
export type CommandCall = Readonly<{ command: string; intent: string | null; params: JsonObject }>
export type IntentFault = 'not-text' | 'blank' | 'multiline' | 'too-long'

export type CommandCallRejection =
  | Readonly<{ kind: 'unreadable'; reason: string }>
  | Readonly<{ kind: 'not-object' }>
  | Readonly<{ kind: 'command-missing' }>
  | Readonly<{ kind: 'command-unknown'; command: string }>
  | Readonly<{ kind: 'extra-field'; field: string }>
  | Readonly<{ kind: 'field-conflict'; field: string }>
  | Readonly<{ kind: 'params-not-object' }>
  | Readonly<{ kind: 'command-mismatch'; command: string; admitted: string | null }>
  | Readonly<{ kind: 'intent-missing'; command: string }>
  | Readonly<{ kind: 'intent-invalid'; command: string; fault: IntentFault }>

const EMPTY: JsonObject = Object.freeze({ kind: 'object', entries: Object.freeze([]) })
export const COMMAND_CALL_MAX_BYTES = 4_194_304

const CALL_LIMITS: JsonLimits = {
  maxBytes: COMMAND_CALL_MAX_BYTES,
  maxDepth: 64,
  maxItems: 65536,
  maxMembers: 8192,
  maxStringLength: COMMAND_CALL_MAX_BYTES,
  maxNumberLength: 64,
}

const UTF8 = new TextEncoder()

/** Why an intent value is not one line of text within the byte bound, or null when it is. */
export function intentFault(value: unknown): IntentFault | null {
  if (typeof value !== 'string') return 'not-text'
  if (value.trim().length === 0) return 'blank'
  if (/[\r\n\u2028\u2029]/u.test(value)) return 'multiline'
  return UTF8.encode(value).length > INTENT_MAX_BYTES ? 'too-long' : null
}

/** A command that declares background permission needs an intent; others may give one. */
export function needsIntent(shape: CommandShape, command: string | null): boolean {
  return shape.commands.some(entry => entry.name === command && entry.background !== undefined)
}

function intentIn(
  shape: CommandShape,
  command: string,
  value: JsonObject,
): Outcome<string | null, CommandCallRejection> {
  const given = value.entries.find(entry => entry.key === INTENT_FIELD)?.value
  if (given === undefined)
    return needsIntent(shape, command) ? fail({ kind: 'intent-missing', command }) : succeed(null)
  if (given.kind !== 'string') return fail({ kind: 'intent-invalid', command, fault: 'not-text' })
  const fault = intentFault(given.value)
  return fault === null ? succeed(given.value) : fail({ kind: 'intent-invalid', command, fault })
}

export function decodeCommandCall(
  shape: CommandShape,
  value: JsonValue,
): Outcome<CommandCall, CommandCallRejection> {
  if (value.kind !== 'object') return fail({ kind: 'not-object' })
  const selected = commandIn(namesOf(shape), value)
  if ('failure' in selected) return selected
  const command = selected.ok
  const intent = intentIn(shape, command, value)
  if ('failure' in intent) return intent
  const rest = value.entries.filter(
    entry => entry.key !== COMMAND_FIELD && entry.key !== INTENT_FIELD,
  )
  if (shape.encoding === 'flat')
    return succeed({ command, intent: intent.ok, params: { kind: 'object', entries: rest } })
  const params = rest.find(entry => entry.key === PARAMS_FIELD)?.value ?? EMPTY
  if (params.kind !== 'object') return fail({ kind: 'params-not-object' })
  const strays = rest.filter(entry => entry.key !== PARAMS_FIELD)
  const declared = declaredFields(shape, command)
  for (const { key } of strays) {
    if (!declared.includes(key)) return fail({ kind: 'extra-field', field: key })
    if (params.entries.some(entry => entry.key === key))
      return fail({ kind: 'field-conflict', field: key })
  }
  return succeed({
    command,
    intent: intent.ok,
    params:
      strays.length === 0 ? params : { kind: 'object', entries: [...params.entries, ...strays] },
  })
}

function declaredFields(shape: CommandShape, command: string): readonly string[] {
  const parameters = shape.commands.find(entry => entry.name === command)?.parameters
  if (parameters?.kind !== 'declared') return []
  return forms(parameters.value.schema).flatMap(form => {
    const properties = member(form, 'properties')
    return properties?.kind === 'object' ? properties.entries.map(entry => entry.key) : []
  })
}

function namesOf(shape: CommandShape): readonly string[] {
  return shape.commands.map(entry => entry.name)
}

export function selectCommand(
  commands: readonly string[],
  value: JsonValue,
): Outcome<string, CommandCallRejection> {
  return value.kind === 'object' ? commandIn(commands, value) : fail({ kind: 'not-object' })
}

function commandIn(
  commands: readonly string[],
  value: JsonObject,
): Outcome<string, CommandCallRejection> {
  const named = value.entries.find(entry => entry.key === COMMAND_FIELD)
  if (named === undefined || named.value.kind !== 'string') return fail({ kind: 'command-missing' })
  const command = named.value.value
  return commands.includes(command) ? succeed(command) : fail({ kind: 'command-unknown', command })
}

export function selectCommandText(
  commands: readonly string[],
  text: string,
): Outcome<string, CommandCallRejection> {
  const read = readJsonText(text, CALL_LIMITS)
  if (read.kind !== 'ok') return fail({ kind: 'unreadable', reason: read.kind })
  return selectCommand(commands, read.value)
}

export function encodeCommandCall(encoding: CommandCallEncoding, call: CommandCall): JsonObject {
  const command: JsonEntry = { key: COMMAND_FIELD, value: { kind: 'string', value: call.command } }
  const intent: JsonEntry[] =
    call.intent === null
      ? []
      : [{ key: INTENT_FIELD, value: { kind: 'string', value: call.intent } }]
  return {
    kind: 'object',
    entries:
      encoding === 'flat'
        ? [command, ...intent, ...call.params.entries]
        : [command, ...intent, { key: PARAMS_FIELD, value: call.params }],
  }
}

export function decodeCommandCallText(
  shape: CommandShape,
  text: string,
): Outcome<CommandCall, CommandCallRejection> {
  const read = readJsonText(text, CALL_LIMITS)
  if (read.kind !== 'ok') return fail({ kind: 'unreadable', reason: read.kind })
  return decodeCommandCall(shape, read.value)
}

export function commandArguments(
  definition: ToolDefinition,
  admitted: string | null,
  args: ToolArguments,
): Outcome<ToolArguments, Readonly<{ kind: 'invalid'; reason: string }>> {
  if (definition.kind === 'function' || !args.complete) return succeed(args)
  const call = decodeCommandCallText(definition, args.effective)
  if ('failure' in call) return fail({ kind: 'invalid', reason: rejectionText(call.failure) })
  if (call.ok.command !== admitted) {
    const mismatch: CommandCallRejection = {
      kind: 'command-mismatch',
      command: call.ok.command,
      admitted,
    }
    return fail({ kind: 'invalid', reason: rejectionText(mismatch) })
  }
  return succeed({ ...args, effective: writeJsonText(call.ok.params) })
}

function member(value: JsonValue, key: string): JsonValue | undefined {
  return value.kind === 'object' ? value.entries.find(entry => entry.key === key)?.value : undefined
}
function strings(value: JsonValue | undefined): readonly string[] {
  return value?.kind === 'array'
    ? value.items.flatMap(item => (item.kind === 'string' ? [item.value] : []))
    : []
}

const OPEN_OBJECT: JsonValue = Object.freeze({
  kind: 'object',
  entries: Object.freeze([
    Object.freeze({ key: 'type', value: Object.freeze({ kind: 'string', value: 'object' }) }),
  ]),
})

function stringMember(value: JsonValue, key: string): string | undefined {
  const found = member(value, key)
  return found?.kind === 'string' ? found.value : undefined
}
function itemsOf(value: JsonValue, key: string): readonly JsonValue[] {
  const found = member(value, key)
  return found?.kind === 'array' ? found.items : []
}
function unionItems(value: JsonValue): readonly JsonValue[] | undefined {
  const union = member(value, 'oneOf') ?? member(value, 'anyOf')
  return union?.kind === 'array' ? union.items : undefined
}
function forms(schema: JsonValue): readonly JsonValue[] {
  return unionItems(schema) ?? [schema]
}
function isNull(value: JsonValue): boolean {
  return stringMember(value, 'type') === 'null'
}
function enumChoices(value: JsonValue): readonly string[] {
  const constant = stringMember(value, 'const')
  return constant !== undefined ? [constant] : strings(member(value, 'enum'))
}
function isOptionalOption(option: JsonValue): boolean {
  return (
    member(option, 'default') !== undefined ||
    isNull(option) ||
    (unionItems(option)?.some(isNull) ?? false)
  )
}
function fieldOptions(alternatives: readonly JsonValue[], name: string): readonly JsonValue[] {
  const out: JsonValue[] = []
  for (const form of alternatives) {
    const props = member(form, 'properties')
    const found = props === undefined ? undefined : member(props, name)
    if (found !== undefined) out.push(found)
  }
  return out
}
function signatureField(alternatives: readonly JsonValue[], name: string): string {
  const options = fieldOptions(alternatives, name)
  const optional =
    alternatives.some(form => !strings(member(form, 'required')).includes(name)) ||
    options.some(isOptionalOption)
  const choices = [...new Set(options.flatMap(enumChoices))]
  return `${name}${optional ? '?' : ''}${choices.length === 0 ? '' : `=${choices.join('|')}`}`
}

export function commandSignature(parameters: ToolCommandDeclaration['parameters']): string {
  if (parameters.kind === 'executor-owned') return '{…}'
  const alternatives = forms(parameters.value.schema)
  const names = [
    ...new Set(
      alternatives.flatMap(form => {
        const properties = member(form, 'properties')
        return properties?.kind === 'object' ? properties.entries.map(item => item.key) : []
      }),
    ),
  ]
  return `{${names.map(name => signatureField(alternatives, name)).join(', ')}}`
}

const INTENT_EXAMPLE = '"intent": "<one line: why you make this call>"'

export function commandExample(definition: CommandTable, command: string): string {
  const found = definition.commands.find(item => item.name === command)
  const signature = found === undefined ? '{…}' : commandSignature(found.parameters)
  const fields = signature.slice(1, -1)
  const intent = needsIntent(definition, command) ? `, ${INTENT_EXAMPLE}` : ''
  return definition.encoding === 'flat'
    ? `${definition.name} {"command": "${command}"${intent}${fields === '' ? '' : `, ${fields}`}}`
    : `${definition.name} {"command": "${command}"${intent}, "params": ${signature}}`
}

export function commandMenu(definition: CommandTable): string {
  const form =
    definition.encoding === 'flat'
      ? '{"command": <name>, …fields}'
      : '{"command": <name>, "params": {…fields}}'
  return [
    `Call with ${form}. In signatures, ? marks an optional field and a|b lists the allowed values.`,
    ...definition.commands.map(
      command =>
        `${command.name} ${commandSignature(command.parameters)} - ${command.summary}${command.background === undefined ? '' : INTENT_NOTE}`,
    ),
  ].join('\n')
}

const INTENT_NOTE =
  ' The call also needs top-level "intent" (beside "command"): one line saying why you make it.'

const string = (value: string): JsonValue => ({ kind: 'string', value })
const entry = (key: string, value: JsonValue): JsonEntry => ({ key, value })

function flatFields(commands: CommandTable['commands']): JsonEntry[] {
  const fields = new Map<string, JsonValue>()
  for (const command of commands) {
    if (command.parameters.kind === 'executor-owned') continue
    const properties = member(command.parameters.value.schema, 'properties')
    if (properties?.kind !== 'object') continue
    for (const { key, value } of properties.entries) {
      const known = fields.get(key)
      const same = known !== undefined && writeJsonText(known) === writeJsonText(value)
      fields.set(key, known === undefined || same ? value : EMPTY)
    }
  }
  return [...fields].map(([key, value]) => entry(key, value))
}

const LITERAL_KEYS = new Set(['type', 'enum', 'const'])
const NUMERIC_KEYS = new Set([
  'minimum',
  'maximum',
  'exclusiveMinimum',
  'exclusiveMaximum',
  'minLength',
  'minItems',
  'maxItems',
])
const COMBINATORS = ['properties', 'oneOf', 'anyOf', 'allOf'] as const

function keepSchemaEntry(item: JsonEntry, maxDepth: number, inRequired: boolean): boolean {
  if (LITERAL_KEYS.has(item.key)) return true
  if (!NUMERIC_KEYS.has(item.key)) return false
  if (item.key === 'minLength' && (inRequired || maxDepth === 0)) return false
  return item.value.kind === 'number' && Math.abs(Number(item.value.lexeme)) <= 1_000_000_000
}

function isScalarBranch(item: JsonValue): boolean {
  return COMBINATORS.every(key => member(item, key) === undefined)
}

function writtenType(schema: JsonValue): string | undefined {
  const type = stringMember(schema, 'type')
  if (type !== undefined) return type
  if (member(schema, 'properties') !== undefined) return 'object'
  const literal = member(schema, 'const')
  const [first, ...rest] = literal === undefined ? itemsOf(schema, 'enum') : [literal]
  if (first !== undefined)
    return rest.every(({ kind }) => kind === first.kind) ? first.kind : undefined
  return itemsOf(schema, 'allOf').map(writtenType).find(Boolean)
}

function typed(schema: JsonValue, type: string | undefined, items?: JsonValue): JsonValue {
  if (type === undefined || writtenType(schema) !== undefined) return schema
  if (schema.kind !== 'object' && !(schema.kind === 'boolean' && schema.value)) return schema
  const own = schema.kind === 'object' ? schema.entries.filter(({ key }) => key !== 'type') : []
  const listed = type === 'array' && items !== undefined && member(schema, 'items') === undefined
  const given = [entry('type', string(type)), ...own]
  return { kind: 'object', entries: listed ? [...given, entry('items', items)] : given }
}

function listedType(schema: JsonValue): string | undefined {
  const [first, ...others] = strings(member(schema, 'type')).filter(type => type !== 'null')
  return others.length === 0 ? first : undefined
}

function branchesOf(schema: JsonValue): readonly JsonValue[] | undefined {
  const type = writtenType(schema) ?? listedType(schema)
  return unionItems(schema)?.map(branch => typed(branch, type, member(schema, 'items')))
}

function compactUnion(
  items: readonly JsonValue[],
  depth: number,
  maxDepth: number,
  inRequired: boolean,
): JsonValue {
  const nonNull = items.filter(item => !isNull(item))
  if (nonNull.length === 1) {
    return compactSchema(nonNull[0]!, depth, maxDepth, inRequired)
  }
  if (depth <= maxDepth) {
    const mapped = items.map(item => compactSchema(item, depth, maxDepth, inRequired))
    return { kind: 'object', entries: [entry('anyOf', { kind: 'array', items: mapped })] }
  }
  if (nonNull.length <= 4 && nonNull.every(isScalarBranch)) {
    const mapped = nonNull.map(item => compactSchema(item, depth, depth, inRequired))
    return { kind: 'object', entries: [entry('anyOf', { kind: 'array', items: mapped })] }
  }
  const kinds = [...new Set(nonNull.map(writtenType))]
  if (kinds.includes(undefined)) return EMPTY
  return {
    kind: 'object',
    entries: [entry('type', string(kinds.length === 1 ? kinds[0]! : 'string'))],
  }
}

function shouldExpandObject(
  properties: JsonObject,
  depth: number,
  maxDepth: number,
  inRequired: boolean,
  inArrayItem = false,
): boolean {
  if (depth <= maxDepth) return true
  if (depth === 1) {
    if (inRequired && properties.entries.length <= (inArrayItem ? 6 : 5)) return true
    return (
      properties.entries.length <= 4 &&
      properties.entries.every(item => member(item.value, 'properties') === undefined)
    )
  }
  if (depth === 2 && inArrayItem && properties.entries.length <= 5) {
    return properties.entries.every(item => member(item.value, 'properties') === undefined)
  }
  return false
}

function compactObject(
  value: JsonObject,
  properties: JsonObject,
  depth: number,
  maxDepth: number,
  inRequired: boolean,
  inArrayItem = false,
): JsonValue {
  if (!shouldExpandObject(properties, depth, maxDepth, inRequired, inArrayItem)) return OPEN_OBJECT
  if (properties.entries.length === 0) return OPEN_OBJECT
  const req = strings(member(value, 'required')).filter(name => {
    const field = member(properties, name)
    return field !== undefined && member(field, 'default') === undefined
  })
  const reqSet = new Set(req)
  const nextProps = properties.entries.map(item =>
    entry(
      item.key,
      compactSchema(item.value, depth + 1, maxDepth, reqSet.has(item.key), inArrayItem),
    ),
  )
  return {
    kind: 'object',
    entries: [
      entry('type', string('object')),
      ...(req.length === 0 ? [] : [entry('required', { kind: 'array', items: req.map(string) })]),
      entry('properties', { kind: 'object', entries: nextProps }),
    ],
  }
}

function kindOf(schema: JsonValue): JsonValue {
  const type = writtenType(schema)
  return { kind: 'object', entries: type === undefined ? [] : [entry('type', string(type))] }
}

function shouldExpandArray(
  items: JsonValue,
  depth: number,
  maxDepth: number,
  inRequired: boolean,
): boolean {
  if (depth <= maxDepth) return true
  if (depth !== 1) return false
  const itemProps = member(items, 'properties')
  return (
    itemProps === undefined ||
    (inRequired && itemProps.kind === 'object' && itemProps.entries.length <= 6)
  )
}

function compactSchema(
  value: JsonValue,
  depth: number,
  maxDepth: number,
  inRequired = true,
  inArrayItem = false,
): JsonValue {
  if (value.kind !== 'object') return value
  const union = branchesOf(value)
  if (union !== undefined) return compactUnion(union, depth, maxDepth, inRequired)
  const properties = member(value, 'properties')
  if (properties?.kind === 'object') {
    return compactObject(value, properties, depth, maxDepth, inRequired, inArrayItem)
  }
  const kept = value.entries.filter(item => keepSchemaEntry(item, maxDepth, inRequired))
  const items = member(value, 'items')
  if (items !== undefined && shouldExpandArray(items, depth, maxDepth, inRequired)) {
    return {
      kind: 'object',
      entries: [...kept, entry('items', compactSchema(items, depth, maxDepth, inRequired, true))],
    }
  }
  if (items !== undefined)
    return { kind: 'object', entries: [...kept, entry('items', kindOf(items))] }
  return kept.length > 0 ? { kind: 'object', entries: kept } : kindOf(value)
}

function hasOptionalFields(form: JsonValue): boolean {
  const props = member(form, 'properties')
  const propCount = props?.kind === 'object' ? props.entries.length : 0
  return strings(member(form, 'required')).length < propCount
}

function collectCommandForms(commands: CommandTable['commands']): readonly JsonValue[] {
  return commands
    .filter(({ name }) => name !== 'help')
    .flatMap(({ parameters }) => {
      if (parameters.kind !== 'declared') return []
      const { schema } = parameters.value
      return (branchesOf(schema) ?? [schema]).map(form => typed(form, 'object'))
    })
}

function wrappedParamsSchema(commands: CommandTable['commands']): JsonValue {
  if (commands.some(command => command.parameters.kind === 'executor-owned')) return OPEN_OBJECT
  const hasHelp = commands.some(command => command.name === 'help')
  const maxDepth = hasHelp ? 0 : 4
  const commandForms = collectCommandForms(commands)
  const branches = new Map<string, JsonValue>()
  let allowOpen = hasHelp
  for (const form of commandForms) {
    if (hasOptionalFields(form)) allowOpen = true
    const compact = compactSchema(form, 0, maxDepth)
    branches.set(writeJsonText(compact), compact)
  }
  if (allowOpen) branches.set(writeJsonText(OPEN_OBJECT), OPEN_OBJECT)
  const unique = [...branches.values()]
  return unique.length === 1
    ? unique[0]!
    : { kind: 'object', entries: [entry('anyOf', { kind: 'array', items: unique })] }
}

export function commandCallSchema(definition: CommandTable): JsonValue {
  const command = {
    kind: 'object' as const,
    entries: [
      entry('type', string('string')),
      entry('enum', { kind: 'array', items: definition.commands.map(item => string(item.name)) }),
    ],
  }
  const properties: JsonEntry[] = [entry(COMMAND_FIELD, command)]
  if (definition.commands.some(item => item.background !== undefined || item.carries === true))
    properties.push(
      entry(INTENT_FIELD, {
        kind: 'object',
        entries: [
          entry('type', string('string')),
          entry(
            'description',
            string('One line saying why you make this call. Required by the commands that say so.'),
          ),
        ],
      }),
    )
  if (definition.encoding === 'wrapped')
    properties.push(entry(PARAMS_FIELD, wrappedParamsSchema(definition.commands)))
  else properties.push(...flatFields(definition.commands))
  return {
    kind: 'object',
    entries: [
      entry('type', string('object')),
      entry('required', { kind: 'array', items: [string(COMMAND_FIELD)] }),
      entry('properties', { kind: 'object', entries: properties }),
      entry('additionalProperties', { kind: 'boolean', value: definition.encoding === 'flat' }),
    ],
  }
}

function rejectionText(rejection: CommandCallRejection): string {
  switch (rejection.kind) {
    case 'unreadable':
      return `the arguments are not JSON (${rejection.reason})`
    case 'not-object':
      return 'the arguments are not a JSON object'
    case 'command-missing':
      return 'the arguments name no command'
    case 'command-unknown':
      return `there is no command "${rejection.command}"`
    case 'extra-field':
      return `"${rejection.field}" is not a call field; put command fields in "params"`
    case 'field-conflict':
      return `"${rejection.field}" is given both inside and outside "params"; give it once, inside "params"`
    case 'params-not-object':
      return '"params" is not a JSON object'
    case 'command-mismatch':
      return `the call names "${rejection.command}" but "${String(rejection.admitted)}" was admitted`
    case 'intent-missing':
      return `"${rejection.command}" needs "intent": one line saying why you make this call`
    case 'intent-invalid':
      return `"intent" must be one line of text of at most ${INTENT_MAX_BYTES} bytes (${rejection.fault})`
    default: {
      const exhaustive: never = rejection
      return exhaustive
    }
  }
}

export function commandGuide(definition: CommandTable, command?: string): string {
  const found = definition.commands.find(item => item.name === command)
  const body = found === undefined ? [commandMenu(definition)] : commandUsage(definition, found)
  return [...body, ...(definition.guide === undefined ? [] : [definition.guide])].join('\n')
}

function commandUsage(definition: CommandTable, command: ToolCommandDeclaration): string[] {
  const lines = [`Usage: ${commandExample(definition, command.name)}`, command.summary]
  if (command.parameters.kind === 'executor-owned')
    return [...lines, declaredReturnGuide(command.returns)]
  const { schema, descriptions } = command.parameters.value
  return [
    ...lines,
    `JSON Schema: ${writeJsonText(schema)}`,
    ...descriptions.map(item => `${item.path}: ${item.text}`),
    declaredReturnGuide(command.returns),
  ]
}

export function describeCommandCallRejection(
  definition: CommandTable,
  rejection: CommandCallRejection,
): string {
  const usage =
    rejection.kind === 'intent-missing' || rejection.kind === 'intent-invalid'
      ? commandGuide(definition, rejection.command)
      : commandGuide(definition)
  return `${definition.name}: ${rejectionText(rejection)}.\n${usage}`
}

/** All the faults of the arguments of a command, with its one line of usage; help has the rest. */
export function argumentsRefusedText(
  definition: CommandTable,
  command: string,
  problems: Extract<CallFailure, { kind: 'invalid' }>['problems'],
): string {
  const rest = definition.commands.some(item => item.name === 'help')
    ? ` ${definition.name} help ${command} gives the rest.`
    : ''
  return `${callFailureText(`${definition.name} ${command}`, { kind: 'invalid', problems })}\nUsage: ${commandExample(definition, command)}.${rest}`
}

export function describeCommandArgumentsRejection(
  definition: CommandTable,
  command: string,
  reason: string,
): string {
  return `${definition.name} ${command}: ${reason}.\n${commandGuide(definition, command)}`
}

export function flatConflict(
  commands: readonly Pick<ToolCommandDeclaration, 'name' | 'parameters'>[],
): string | undefined {
  for (const command of commands) {
    if (command.parameters.kind === 'executor-owned') return command.name
    const properties = member(command.parameters.value.schema, 'properties')
    if (
      properties?.kind === 'object' &&
      properties.entries.some(item => item.key === COMMAND_FIELD || item.key === INTENT_FIELD)
    )
      return command.name
  }
  return undefined
}
