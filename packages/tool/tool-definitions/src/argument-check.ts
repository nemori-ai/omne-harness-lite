import { writeJsonText, type JsonLimits, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import {
  argumentProblems,
  createDefaultParameterCodec,
  type ArgumentIssue,
  type CallProblem,
} from '@omne-harness/tool-contract/provider'

export type Problems = readonly [CallProblem, ...CallProblem[]]
export type ArgumentsRefusal = Readonly<{
  kind: 'incomplete' | 'invalid'
  reason: string
  problems: Problems
}>
export type Checked<A> = Outcome<A, ArgumentsRefusal>

/** The part of JSON Schema the parameters of these tools are written in. */
type Shape = Readonly<{
  type?: string
  const?: unknown
  enum?: readonly unknown[]
  anyOf?: readonly Shape[]
  minLength?: number
  maxLength?: number
  pattern?: string
  minimum?: number
  maximum?: number
  exclusiveMinimum?: number
  items?: Shape
  minItems?: number
  maxItems?: number
  properties?: Readonly<Record<string, Shape>>
  required?: readonly string[]
  additionalProperties?: boolean | Shape
}>
type Path = readonly PropertyKey[]
type Fields = Readonly<Record<string, unknown>>
type Issues = Generator<ArgumentIssue>

export const refused = (
  problems: Problems,
  kind: ArgumentsRefusal['kind'] = 'invalid',
): ArgumentsRefusal => ({
  kind,
  reason: problems.map(({ at, takes }) => `${at}: ${takes}`).join('; '),
  problems,
})
export const oneProblem = (at: string, got: string | null, takes: string): Problems => [
  { at, got, takes },
]

function kindOf(value: unknown): string {
  if (Array.isArray(value)) return 'array'
  return value === null ? 'null' : typeof value
}
const hasType = (type: string, value: unknown) =>
  type === 'integer' ? Number.isSafeInteger(value) : kindOf(value) === type

function* sizeIssues(path: Path, origin: string, count: number, least = 0, most = Infinity) {
  if (count < least) yield { code: 'too_small', path, origin, minimum: least, message: '' }
  if (count > most) yield { code: 'too_big', path, origin, maximum: most, message: '' }
}

function* textIssues(shape: Shape, value: string, path: Path): Issues {
  if (value === '' && (shape.minLength ?? 0) > 0)
    return yield { path, message: 'it must not be empty' }
  yield* sizeIssues(path, 'string', [...value].length, shape.minLength, shape.maxLength)
  if (shape.pattern !== undefined && !new RegExp(shape.pattern, 'u').test(value))
    yield { path, message: `it takes text of the form ${shape.pattern}` }
}

function* numberIssues(shape: Shape, value: number, path: Path): Issues {
  yield* sizeIssues(path, 'number', value, shape.minimum, shape.maximum)
  const above = shape.exclusiveMinimum
  if (above !== undefined && value <= above)
    yield { path, message: `it takes a number above ${String(above)}` }
}

function* listIssues(shape: Shape, value: readonly unknown[], path: Path): Issues {
  yield* sizeIssues(path, 'array', value.length, shape.minItems, shape.maxItems)
  if (shape.items !== undefined)
    for (const [index, item] of value.entries())
      yield* issuesOf(shape.items, item, [...path, index])
}

function* objectIssues(shape: Shape, value: Fields, path: Path): Issues {
  const { properties = {}, required = [], additionalProperties: others } = shape
  const extra = Object.keys(value).filter(key => !Object.hasOwn(properties, key))
  if (others === false && extra.length > 0)
    yield { code: 'unrecognized_keys', path, keys: extra, message: '' }
  if (typeof others === 'object')
    for (const key of extra) yield* issuesOf(others, value[key], [...path, key])
  for (const [key, property] of Object.entries(properties))
    if (Object.hasOwn(value, key)) yield* issuesOf(property, value[key], [...path, key])
    else if (required.includes(key)) yield* missingIssues(property, [...path, key])
}

/** A field that must be there is not, whatever its own schema says of the values it takes. */
function* missingIssues(shape: Shape, path: Path): Issues {
  const issues = [...issuesOf(shape, undefined, path)]
  yield* issues.length > 0 ? issues : [{ path, message: 'give it' }]
}

function* issuesOf(shape: Shape, value: unknown, path: Path = []): Issues {
  if (shape.anyOf !== undefined) {
    const errors = shape.anyOf.map(branch => [...issuesOf(branch, value)])
    if (errors.every(branch => branch.length > 0))
      yield { code: 'invalid_union', path, errors, message: '' }
    return
  }
  const values = shape.const === undefined ? shape.enum : [shape.const]
  if (values !== undefined && !values.includes(value))
    return yield { code: 'invalid_value', path, values, message: '' }
  const { type } = shape
  if (type !== undefined && !hasType(type, value)) {
    const expected = type === 'integer' ? 'int' : type
    return yield { code: 'invalid_type', path, expected, message: '' }
  }
  if (typeof value === 'string') yield* textIssues(shape, value, path)
  else if (typeof value === 'number') yield* numberIssues(shape, value, path)
  else if (Array.isArray(value)) yield* listIssues(shape, value, path)
  else if (kindOf(value) === 'object') yield* objectIssues(shape, value as Fields, path)
}

const NOTES = new Set([
  '$schema',
  '$comment',
  'title',
  'description',
  'default',
  'examples',
  'deprecated',
  'readOnly',
  'writeOnly',
])
const TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object', 'null'])
const isFields = (value: unknown): value is Fields => kindOf(value) === 'object'
const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0
const isScalar = (value: unknown) => !['array', 'object'].includes(kindOf(value))
const isSome = (value: unknown): value is readonly unknown[] =>
  Array.isArray(value) && value.length > 0

function isPattern(value: unknown): boolean {
  if (typeof value !== 'string') return false
  try {
    return new RegExp(value, 'u').source !== ''
  } catch {
    return false
  }
}

const CHECKED: Readonly<Record<string, readonly [(value: unknown) => boolean, string]>> = {
  type: [value => typeof value === 'string' && TYPES.has(value), 'takes the name of one type'],
  const: [isScalar, 'takes one text, number, true, false or null'],
  enum: [value => isSome(value) && value.every(isScalar), 'lists texts, numbers, booleans or null'],
  anyOf: [isSome, 'lists at least one schema'],
  minLength: [isCount, 'takes a count'],
  maxLength: [isCount, 'takes a count'],
  pattern: [isPattern, 'takes a regular expression'],
  minimum: [Number.isFinite, 'takes a number'],
  maximum: [Number.isFinite, 'takes a number'],
  exclusiveMinimum: [Number.isFinite, 'takes a number'],
  items: [isFields, 'takes one schema'],
  minItems: [isCount, 'takes a count'],
  maxItems: [isCount, 'takes a count'],
  properties: [isFields, 'takes an object of schemas'],
  required: [
    value => Array.isArray(value) && value.every(name => typeof name === 'string'),
    'lists names of properties',
  ],
  additionalProperties: [
    value => typeof value === 'boolean' || isFields(value),
    'takes true, false or one schema',
  ],
}

function keywordGap(schema: Fields, key: string, at: string): string | null {
  const known = Object.hasOwn(CHECKED, key) ? CHECKED[key] : undefined
  if (known === undefined)
    return `${at}: ${key} is not checked by the host: write the rule with ${Object.keys(CHECKED).join(', ')}, or say it in the description`
  const [lawful, takes] = known
  if (!lawful(schema[key])) return `${at}: ${key} ${takes}`
  if (key !== 'anyOf' && 'anyOf' in schema)
    return `${at}: ${key} stands beside anyOf and would not be checked: write it in each schema of anyOf`
  if (key === 'enum' && 'const' in schema)
    return `${at}: enum stands beside const and would not be checked: write one of them`
  const { properties = {} } = schema
  const missing =
    key === 'required'
      ? (schema[key] as readonly string[]).find(name => !Object.hasOwn(properties as Fields, name))
      : undefined
  return missing === undefined ? null : `${at}: required names ${missing}, not in its properties`
}

function* partsOf(schema: Fields, at: string): Generator<readonly [unknown, string]> {
  const { properties = {}, items, additionalProperties: others, anyOf = [] } = schema
  for (const [name, part] of Object.entries(properties as Fields)) yield [part, `${at}.${name}`]
  if (items !== undefined) yield [items, `${at}[]`]
  if (isFields(others)) yield [others, `${at}.*`]
  for (const part of anyOf as readonly unknown[]) yield [part, at]
}

/** Where a schema asks for something `schemaProblems` would let pass unchecked, or null: `at` names the schema. */
export function schemaGap(schema: unknown, at = 'params'): string | null {
  if (!isFields(schema)) return `${at} is no schema: it takes an object`
  for (const key of Object.keys(schema)) {
    const gap = NOTES.has(key) ? null : keywordGap(schema, key, at)
    if (gap !== null) return gap
  }
  for (const [part, where] of partsOf(schema, at)) {
    const gap = schemaGap(part, where)
    if (gap !== null) return gap
  }
  return null
}

/** Every place the value does not fit the schema, or null. */
export function schemaProblems(
  schema: object,
  value: unknown,
  others: readonly ArgumentIssue[] = [],
): Problems | null {
  const issues = [...issuesOf(schema as Shape, value), ...others]
  return issues.length === 0 ? null : argumentProblems(issues, value)
}

const nameOf = (path: Path): string =>
  path
    .map((part, index) =>
      typeof part === 'number' ? `[${String(part)}]` : `${index === 0 ? '' : '.'}${String(part)}`,
    )
    .join('') || 'the arguments'

type Longest = Readonly<{ path: Path; bytes: number }>
function longestText(value: unknown, path: Path = []): Longest {
  if (typeof value === 'string') return { path, bytes: Buffer.byteLength(value) }
  let most: Longest = { path, bytes: 0 }
  if (typeof value !== 'object' || value === null) return most
  for (const [key, part] of Array.isArray(value) ? value.entries() : Object.entries(value)) {
    const one = longestText(part, [...path, key])
    if (one.bytes > most.bytes) most = one
  }
  return most
}

const IN_PARTS = 'send a long text in parts, or put it in a file first'
const TOO_LONG = new Set(['budget:maxBytes', 'budget:maxStringLength'])

function unread(
  { kind, reason }: Readonly<{ kind: 'incomplete' | 'invalid'; reason: string }>,
  effective: string,
  limits: JsonLimits,
  inParts: string,
): ArgumentsRefusal {
  const whole = (takes: string) => refused(oneProblem('the arguments', null, takes), kind)
  if (kind === 'incomplete') return whole('they arrived cut off; send the whole call again')
  if (TOO_LONG.has(reason)) {
    const { path, bytes } = longestText(JSON.parse(effective))
    const most = Math.min(limits.maxBytes, limits.maxStringLength)
    const takes = `the arguments of one call hold at most ${String(most)} bytes; ${inParts}`
    return refused(oneProblem(nameOf(path), `${String(bytes)} bytes`, takes))
  }
  if (reason === 'duplicate-key') return whole('one field stands there twice; give each field once')
  return whole(
    reason.startsWith('budget:')
      ? 'they are nested too deep, or hold too many values'
      : `they are not JSON (${reason})`,
  )
}

export type ReadArguments = Readonly<{ json: JsonValue; plain: unknown }>
type Input = Parameters<ReturnType<typeof codecOf>['parse']>[0]

/** Reads the arguments of a call and holds them to a schema, and to what `others` finds that a schema cannot say; a failure lists every fault at once. */
export function argumentsReader(
  limits: JsonLimits,
  schema: object,
  inParts: string = IN_PARTS,
  others: (json: JsonValue) => readonly ArgumentIssue[] = () => [],
): (input: Input) => Checked<ReadArguments> {
  const codec = codecOf(limits)
  return input => {
    const parsed = codec.parse(input)
    if ('failure' in parsed) return fail(unread(parsed.failure, input.effective, limits, inParts))
    const plain: unknown = JSON.parse(writeJsonText(parsed.ok))
    const problems = schemaProblems(schema, plain, others(parsed.ok))
    return problems === null ? succeed({ json: parsed.ok, plain }) : fail(refused(problems))
  }
}

function codecOf(limits: JsonLimits) {
  const made = createDefaultParameterCodec(limits)
  if ('failure' in made) throw new TypeError(made.failure.reason)
  return made.ok
}
