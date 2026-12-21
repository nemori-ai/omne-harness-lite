import { judgeJsonValue, readJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract, ToolCommandBackground } from '@omne-harness/tool-contract'
import type { ProgramSide } from './program-side.ts'
import {
  createDefaultParameterCodec,
  describedAdoption,
  type ParameterCodec,
  type ToolMediaFragment,
} from '@omne-harness/tool-contract/provider'

export const adoption = describedAdoption({
  owner: '@omne-harness/tool-definitions',
  name: 'files-shell-protocol',
  revision: '2',
  changes:
    'One declaration per tool with the command named in the call, usage on invalid input, help by command name and Files write with parents.',
})
const limits = {
  maxBytes: 1048576,
  maxDepth: 24,
  maxItems: 32768,
  maxMembers: 4096,
  maxStringLength: 1048576,
  maxNumberLength: 32,
}
export const MOST_STEPS = 20
export type Field = Readonly<{
  name: string
  kind:
    | 'string'
    | 'text'
    | 'positive'
    | 'offset'
    | 'boolean'
    | 'env'
    | 'terminal'
    | 'reference'
    | 'edits'
    | 'strings'
    | 'json'
    | 'steps'
    | 'region'
    | 'seconds'
    | 'frames'
  required?: boolean
  choices?: readonly string[]
  default?: string
  description: string
}>
export type Command = Readonly<{
  name: string
  summary: string
  fields: readonly Field[]
  background?: ToolCommandBackground
  program?: ProgramSide
  /** The command changes nothing another call can observe. */
  readOnly?: true
}>
export type ExactEdit = Readonly<{ path: string; old_text: string; new_text: string }>
export function tree(value: unknown): JsonValue {
  const parsed = readJsonText(JSON.stringify(value), limits)
  if (parsed.kind !== 'ok') throw new TypeError('Invalid protocol JSON')
  return parsed.value
}
function entries(value: JsonValue) {
  return value.kind === 'object'
    ? new Map(value.entries.map(entry => [entry.key, entry.value]))
    : null
}
function validString(value: JsonValue, field: Field): boolean {
  return (
    value.kind === 'string' &&
    (field.kind === 'text' || value.value.length > 0) &&
    (field.choices === undefined || field.choices.includes(value.value))
  )
}
function validNumber(value: JsonValue, field: Field): boolean {
  return (
    value.kind === 'number' &&
    Number.isSafeInteger(Number(value.lexeme)) &&
    Number(value.lexeme) >= (field.kind === 'positive' ? 1 : 0)
  )
}
function validBoolean(value: JsonValue): boolean {
  return value.kind === 'boolean'
}
function chosen(items: readonly JsonValue[], choices: readonly string[] | undefined): boolean {
  return (
    choices === undefined ||
    (items.length >= 1 &&
      items.length <= choices.length &&
      items.every(item => choices.includes(textValue(item))))
  )
}
function validStrings(value: JsonValue, field: Field): boolean {
  return (
    value.kind === 'array' &&
    value.items.every(item => item.kind === 'string') &&
    chosen(value.items, field.choices)
  )
}
const isNumber = (value: JsonValue | undefined) => value?.kind === 'number'
const MOST_FRAMES_PER_SECOND = 30
const SIZE_SIDES = ['width', 'height'] as const
function numbersOnly(value: JsonValue, keys: readonly string[]): boolean {
  const fields = entries(value)
  return (
    fields !== null && fields.size === keys.length && keys.every(key => isNumber(fields.get(key)))
  )
}
function validFrames(value: JsonValue): boolean {
  const fields = entries(value)
  if (fields === null || !isNumber(fields.get('fps'))) return false
  return [...fields].every(([key, part]) => {
    if (key === 'fps') return true
    const sides = key === 'size' ? SIZE_SIDES : key === 'crop' ? REGION_SIDES : null
    return sides !== null && numbersOnly(part, sides)
  })
}
function validEnv(value: JsonValue): boolean {
  return value.kind === 'object' && value.entries.every(entry => entry.value.kind === 'string')
}
/** Where an argument is wrong and how: a key it lacks, a key it should not have, or a wrong value. */
type Problem = Readonly<{ kind: 'missing' | 'unknown' | 'invalid'; path: string }>
type Check = (value: JsonValue, field: Field, at: string) => Problem | null
const invalidAt = (path: string): Problem => ({ kind: 'invalid', path })
const whole =
  (valid: (value: JsonValue, field: Field) => boolean): Check =>
  (value, field, at) =>
    valid(value, field) ? null : invalidAt(at)
/** An object with exactly these keys: its first unexpected key, first wrong value, or first missing key. */
function objectProblem(
  value: JsonValue,
  at: string,
  keys: readonly string[],
  valid: (key: string, part: JsonValue) => boolean,
): Problem | null {
  const fields = entries(value)
  if (fields === null) return invalidAt(at)
  for (const [key, part] of fields) {
    if (!keys.includes(key)) return { kind: 'unknown', path: `${at}.${key}` }
    if (!valid(key, part)) return invalidAt(`${at}.${key}`)
  }
  const missing = keys.find(key => !fields.has(key))
  return missing === undefined ? null : { kind: 'missing', path: `${at}.${missing}` }
}
const nonEmptyText = (_key: string, part: JsonValue) =>
  part.kind === 'string' && part.value.length > 0
const TERMINAL_FIELDS = ['id', 'generation'] as const
const REFERENCE_FIELDS = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const
const REGION_SIDES = ['x', 'y', 'width', 'height'] as const
function regionSide(key: string, side: JsonValue): boolean {
  if (side.kind !== 'number' || !Number.isSafeInteger(Number(side.lexeme))) return false
  return Number(side.lexeme) >= (key === 'width' || key === 'height' ? 1 : 0)
}
const EDIT_FIELDS = ['path', 'old_text', 'new_text'] as const
const editPart = (key: string, part: JsonValue) =>
  part.kind === 'string' && (key === 'new_text' || part.value.length > 0)
function editsProblem(value: JsonValue, _field: Field, at: string): Problem | null {
  if (value.kind !== 'array' || value.items.length === 0) return invalidAt(at)
  for (const [index, item] of value.items.entries()) {
    const problem = objectProblem(item, `${at}[${index}]`, EDIT_FIELDS, editPart)
    if (problem !== null) return problem
  }
  return null
}
const checks: Record<Field['kind'], Check> = {
  string: whole(validString),
  text: whole(validString),
  positive: whole(validNumber),
  offset: whole(validNumber),
  boolean: whole(validBoolean),
  strings: whole(validStrings),
  env: whole(validEnv),
  terminal: (value, _field, at) => objectProblem(value, at, TERMINAL_FIELDS, nonEmptyText),
  reference: (value, _field, at) => objectProblem(value, at, REFERENCE_FIELDS, nonEmptyText),
  edits: editsProblem,
  json: () => null,
  steps: () => null,
  region: (value, _field, at) => objectProblem(value, at, REGION_SIDES, regionSide),
  seconds: whole(isNumber),
  frames: whole(validFrames),
}
function textValue(value: JsonValue | undefined): string {
  return value?.kind === 'string' ? value.value : ''
}
function numberIn(fields: ReadonlyMap<string, JsonValue>, key: string): number {
  const value = fields.get(key)
  return value?.kind === 'number' ? Number(value.lexeme) : 0
}
export type FrameOptions = NonNullable<ToolMediaFragment['frames']>

export class Arguments {
  readonly fields: ReadonlyMap<string, JsonValue>
  constructor(fields: ReadonlyMap<string, JsonValue>) {
    this.fields = fields
  }
  text(name: string): string {
    return textValue(this.fields.get(name))
  }
  optionalText(name: string): string | undefined {
    const value = this.fields.get(name)
    return value?.kind === 'string' ? value.value : undefined
  }
  number(name: string, fallback: number): number {
    const value = this.fields.get(name)
    return value?.kind === 'number' ? Number(value.lexeme) : fallback
  }
  flag(name: string): boolean {
    const value = this.fields.get(name)
    return value?.kind === 'boolean' && value.value
  }
  seconds(name: string): number | undefined {
    const value = this.fields.get(name)
    return value?.kind === 'number' ? Number(value.lexeme) : undefined
  }
  frames(): FrameOptions | undefined {
    const value = this.fields.get('frames')
    const fields = value === undefined ? null : entries(value)
    if (fields === null) return undefined
    const partOf = (name: string) => {
      const part = fields.get(name)
      return part === undefined ? null : entries(part)
    }
    const size = partOf('size')
    const crop = partOf('crop')
    return {
      fps: numberIn(fields, 'fps'),
      ...(size === null
        ? {}
        : { size: { width: numberIn(size, 'width'), height: numberIn(size, 'height') } }),
      ...(crop === null
        ? {}
        : {
            crop: {
              x: numberIn(crop, 'x'),
              y: numberIn(crop, 'y'),
              width: numberIn(crop, 'width'),
              height: numberIn(crop, 'height'),
            },
          }),
    }
  }
  has(name: string): boolean {
    return this.fields.has(name)
  }
  strings(name: string): readonly string[] {
    const value = this.fields.get(name)
    return value?.kind === 'array' ? value.items.map(textValue) : []
  }
  env(name: string): Readonly<Record<string, string>> {
    const value = this.fields.get(name)
    return value?.kind === 'object'
      ? Object.fromEntries(value.entries.map(entry => [entry.key, textValue(entry.value)]))
      : {}
  }
  region(): Readonly<{ x: number; y: number; width: number; height: number }> | null {
    const value = this.fields.get('region')
    const fields = value === undefined ? null : entries(value)
    if (fields === null) return null
    const side = (key: (typeof REGION_SIDES)[number]) => {
      const each = fields.get(key)
      return each?.kind === 'number' ? Number(each.lexeme) : 0
    }
    return { x: side('x'), y: side('y'), width: side('width'), height: side('height') }
  }
  reference(name: string): Readonly<Record<(typeof REFERENCE_FIELDS)[number], string>> {
    const value = this.fields.get(name)
    const fields = value === undefined ? null : entries(value)
    const field = (key: (typeof REFERENCE_FIELDS)[number]) => textValue(fields?.get(key))
    return {
      storage: field('storage'),
      key: field('key'),
      mediaType: field('mediaType'),
      bytes: field('bytes'),
      digest: field('digest'),
    }
  }
  terminal() {
    const value = this.fields.get('terminal')
    const fields = value === undefined ? null : entries(value)
    return fields === null
      ? undefined
      : { id: textValue(fields.get('id')), generation: textValue(fields.get('generation')) }
  }
  edits(): readonly ExactEdit[] {
    const value = this.fields.get('edits')
    return value?.kind === 'array'
      ? value.items.map(item => {
          const fields = entries(item)
          return {
            path: textValue(fields?.get('path')),
            old_text: textValue(fields?.get('old_text')),
            new_text: textValue(fields?.get('new_text')),
          }
        })
      : []
  }
}

function fillDefaults(
  values: ReadonlyMap<string, JsonValue>,
  fields: readonly Field[],
): ReadonlyMap<string, JsonValue> {
  const filled = new Map(values)
  for (const field of fields)
    if (field.default !== undefined && !filled.has(field.name))
      filled.set(field.name, { kind: 'string', value: field.default })
  return filled
}

export function parseFields(value: JsonValue, fields: readonly Field[]) {
  const values = entries(value)
  if (values === null) return fail({ kind: 'invalid', reason: 'object-required' } as const)
  for (const [name, item] of values) {
    const field = fields.find(candidate => candidate.name === name)
    const problem: Problem | null =
      field === undefined ? { kind: 'unknown', path: name } : checks[field.kind](item, field, name)
    if (problem !== null)
      return fail({ kind: 'invalid', reason: `${problem.kind}-field:${problem.path}` } as const)
  }
  const missing = fields.find(field => field.required && !values.has(field.name))
  return missing === undefined
    ? succeed(new Arguments(fillDefaults(values, fields)))
    : fail({ kind: 'invalid', reason: `missing-field:${missing.name}` } as const)
}
export function parseConstruction(value: JsonValue, fields: readonly Field[]) {
  const checked = judgeJsonValue(value, { maxVisits: limits.maxItems })
  return 'rejected' in checked
    ? fail({ kind: 'invalid', reason: `construction-json:${checked.rejected}` } as const)
    : parseFields(checked.ok, fields)
}
export function parameterCodec(command: Command): ParameterCodec<Arguments> {
  const base = createDefaultParameterCodec(limits)
  if ('failure' in base) throw new TypeError(base.failure.reason)
  return {
    adoption,
    parse: input => {
      const parsed = base.ok.parse(input)
      return 'failure' in parsed ? parsed : parseFields(parsed.ok, command.fields)
    },
  }
}
function fieldSchema(field: Field): unknown {
  switch (field.kind) {
    case 'string':
    case 'text':
      return stringSchema(field)
    case 'positive':
    case 'offset':
      return {
        type: 'integer',
        minimum: field.kind === 'positive' ? 1 : 0,
        maximum: Number.MAX_SAFE_INTEGER,
      }
    case 'boolean':
      return { type: 'boolean' }
    case 'json':
      return {}
    case 'steps':
      return {
        type: 'array',
        minItems: 1,
        maxItems: MOST_STEPS,
        items: {
          type: 'object',
          required: ['do'],
          properties: {
            do: {
              type: 'string',
              enum: ['click', 'hover', 'fill', 'select', 'press', 'wait', 'scroll'],
            },
            on: {
              type: 'object',
              properties: {
                ref: { type: 'string' },
                role: { type: 'string' },
                name: { type: 'string' },
                x: { type: 'integer', minimum: 0 },
                y: { type: 'integer', minimum: 0 },
              },
            },
            text: { type: 'string' },
            option: { type: 'string' },
            key: { type: 'string' },
            direction: { type: 'string', enum: ['up', 'down', 'top', 'bottom'] },
          },
        },
      }
    case 'strings':
      if (field.choices !== undefined)
        return {
          type: 'array',
          minItems: 1,
          maxItems: field.choices.length,
          items: { type: 'string', enum: field.choices },
        }
      return { type: 'array', items: { type: 'string' } }
    case 'seconds':
      return { type: 'number', minimum: 0 }
    case 'frames':
      return {
        type: 'object',
        additionalProperties: false,
        required: ['fps'],
        properties: {
          fps: { type: 'number', exclusiveMinimum: 0, maximum: MOST_FRAMES_PER_SECOND },
          size: {
            type: 'object',
            additionalProperties: false,
            required: ['width', 'height'],
            properties: {
              width: { type: 'integer', minimum: 1 },
              height: { type: 'integer', minimum: 1 },
            },
          },
          crop: {
            type: 'object',
            additionalProperties: false,
            required: [...REGION_SIDES],
            properties: {
              x: { type: 'integer', minimum: 0 },
              y: { type: 'integer', minimum: 0 },
              width: { type: 'integer', minimum: 1 },
              height: { type: 'integer', minimum: 1 },
            },
          },
        },
      }
    case 'env':
      return { type: 'object', additionalProperties: { type: 'string' } }
    case 'reference':
      return {
        type: 'object',
        additionalProperties: false,
        required: [...REFERENCE_FIELDS],
        properties: Object.fromEntries(
          REFERENCE_FIELDS.map(key => [key, { type: 'string', minLength: 1 }]),
        ),
      }
    case 'terminal':
      return {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'generation'],
        properties: {
          id: { type: 'string', minLength: 1 },
          generation: { type: 'string', minLength: 1 },
        },
      }
    case 'region':
      return {
        type: 'object',
        additionalProperties: false,
        required: [...REGION_SIDES],
        properties: {
          x: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
          y: { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
          width: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
          height: { type: 'integer', minimum: 1, maximum: Number.MAX_SAFE_INTEGER },
        },
      }
    case 'edits':
      return {
        type: 'array',
        minItems: 1,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['path', 'old_text', 'new_text'],
          properties: {
            path: { type: 'string', minLength: 1 },
            old_text: { type: 'string', minLength: 1 },
            new_text: { type: 'string' },
          },
        },
      }
  }
}
function stringSchema(field: Field): unknown {
  return {
    type: 'string',
    ...(field.kind === 'string' ? { minLength: 1 } : {}),
    ...(field.choices === undefined ? {} : { enum: field.choices }),
    ...(field.default === undefined ? {} : { default: field.default }),
  }
}
export function contract(command: Command): ParameterContract {
  return {
    vocabulary: adoption,
    schema: tree({
      type: 'object',
      additionalProperties: false,
      required: command.fields.filter(field => field.required).map(field => field.name),
      properties: Object.fromEntries(command.fields.map(field => [field.name, fieldSchema(field)])),
    }),
    descriptions: command.fields.map(field => ({ path: field.name, text: field.description })),
  }
}
