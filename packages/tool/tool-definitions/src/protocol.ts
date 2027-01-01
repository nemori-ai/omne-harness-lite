import {
  judgeJsonValue,
  readJsonText,
  writeJsonText,
  type JsonValue,
} from '@omne-harness/json-text'
import { fail, succeed } from '@omne-harness/operation-result'
import type { ParameterContract, ToolCommandBackground } from '@omne-harness/tool-contract'
import type { ProgramSide } from './program-side.ts'
import {
  argumentsReader,
  oneProblem,
  refused,
  schemaProblems,
  type Checked,
} from './argument-check.ts'
import {
  describedAdoption,
  type ArgumentIssue,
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
export type StepsReader<S> = (value: JsonValue | undefined) => readonly S[] | string
export type Field = Readonly<{
  name: string
  required?: boolean
  choices?: readonly string[]
  default?: string
  description: string
}> &
  Readonly<
    | {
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
          | 'region'
          | 'seconds'
          | 'frames'
      }
    /** `step`: the schema of one step, which is the tool's own; `read`: how the tool reads them, or what it takes instead. */
    | { kind: 'steps'; step: object; read: StepsReader<unknown> }
  >
export type Command = Readonly<{
  name: string
  summary: string
  fields: readonly Field[]
  background?: ToolCommandBackground
  program?: ProgramSide
  /** The command changes nothing another call can observe. */
  readOnly?: true
  /** How to send what one call cannot hold. */
  inParts?: string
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
const MOST_FRAMES_PER_SECOND = 30
const REFERENCE_FIELDS = ['storage', 'key', 'mediaType', 'bytes', 'digest'] as const
const REGION_SIDES = ['x', 'y', 'width', 'height'] as const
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
  /** By the reader of the field, which these arguments were already held to. */
  steps<S>(name: string, read: StepsReader<S>): readonly S[] {
    const steps = read(this.fields.get(name))
    if (typeof steps === 'string') throw new TypeError(`${name}: ${steps}`)
    return steps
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

export function parseConstruction(value: JsonValue, fields: readonly Field[]): Checked<Arguments> {
  const checked = judgeJsonValue(value, { maxVisits: limits.maxItems })
  if ('rejected' in checked)
    return fail(refused(oneProblem('the construction', null, checked.rejected)))
  const problems = schemaProblems(fieldsSchema(fields), JSON.parse(writeJsonText(checked.ok)))
  return problems === null ? succeed(argumentsOf(checked.ok, fields)) : fail(refused(problems))
}
const argumentsOf = (value: JsonValue, fields: readonly Field[]) =>
  new Arguments(fillDefaults(entries(value) ?? new Map<string, JsonValue>(), fields))

export function parameterCodec(command: Command): ParameterCodec<Arguments> {
  const { fields, inParts } = command
  const read = argumentsReader(limits, fieldsSchema(fields), inParts, json =>
    stepsIssues(json, fields),
  )
  return {
    adoption,
    parse(input) {
      const given = read(input)
      return 'failure' in given ? given : succeed(argumentsOf(given.ok.json, fields))
    },
  }
}
/** The steps are read by the tool that takes them: it tells which step is wrong and how. */
function stepsIssues(json: JsonValue, fields: readonly Field[]): readonly ArgumentIssue[] {
  const issues: ArgumentIssue[] = []
  for (const field of fields) {
    const value = field.kind === 'steps' ? entries(json)?.get(field.name) : undefined
    if (field.kind !== 'steps' || value === undefined) continue
    const read = field.read(value)
    if (typeof read === 'string') issues.push({ path: [field.name], message: read })
  }
  return issues
}
const checkedSchema = (field: Field) => (field.kind === 'steps' ? {} : fieldSchema(field))
function fieldsSchema(fields: readonly Field[]) {
  return {
    type: 'object',
    additionalProperties: false,
    required: fields.filter(field => field.required).map(field => field.name),
    properties: Object.fromEntries(fields.map(field => [field.name, checkedSchema(field)])),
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
      return { type: 'array', minItems: 1, maxItems: MOST_STEPS, items: field.step }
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
