import { readJsonText, type JsonValue } from '@omne-harness/json-text'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

// An output schema is of the subset of JSON Schema every supporting model record was measured on: it is read into its shape once, and a reply is held to the shape.

type JsonObject = Extract<JsonValue, { kind: 'object' }>
type Scalar = 'string' | 'number' | 'integer' | 'boolean' | 'null'
type Type = 'object' | 'array' | Scalar
type Shape =
  | Readonly<{ type: 'object'; properties: readonly (readonly [string, Shape])[] }>
  | Readonly<{ type: 'array'; items: Shape }>
  | Readonly<{ type: Scalar; allowed: readonly JsonValue[] | null }>
type Read = Outcome<Shape, string>

const TYPES: readonly string[] = [
  'object',
  'array',
  'string',
  'number',
  'integer',
  'boolean',
  'null',
]
const KEYWORDS: Readonly<Record<'object' | 'array' | 'scalar', readonly string[]>> = {
  object: ['type', 'description', 'properties', 'required', 'additionalProperties'],
  array: ['type', 'description', 'items'],
  scalar: ['type', 'description', 'enum'],
}

const member = (schema: JsonObject, key: string): JsonValue | undefined =>
  schema.entries.find(entry => entry.key === key)?.value

const isType = (type: string): type is Type => TYPES.includes(type)

function typeOf(schema: JsonObject): Type | undefined {
  const type = member(schema, 'type')
  return type?.kind === 'string' && isType(type.value) ? type.value : undefined
}

function scalarMisfit(type: Scalar, value: JsonValue): string | undefined {
  switch (type) {
    case 'string':
      return value.kind === 'string' ? undefined : 'is not text'
    case 'number':
      return value.kind === 'number' ? undefined : 'is not a number'
    case 'integer':
      return value.kind === 'number' && Number.isInteger(Number(value.lexeme))
        ? undefined
        : 'is not a whole number'
    case 'boolean':
      return value.kind === 'boolean' ? undefined : 'is not true or false'
    case 'null':
      return value.kind === 'null' ? undefined : 'is not null'
  }
}

/** A scalar as a plain value: a number by its value, whatever its spelling. */
const plainOf = (value: JsonValue): unknown => {
  if (value.kind === 'number') return Number(value.lexeme)
  return 'value' in value ? value.value : null
}

function objectShape(schema: JsonObject, at: string): Read {
  const properties = member(schema, 'properties')
  if (properties?.kind !== 'object') return fail(`${at}/properties is not a mapping of schemas`)
  const additional = member(schema, 'additionalProperties')
  if (additional?.kind !== 'boolean' || additional.value)
    return fail(`${at}/additionalProperties is not false`)
  const names = properties.entries.map(entry => entry.key)
  const required = member(schema, 'required')
  const listed =
    required?.kind === 'array'
      ? required.items.map(item => (item.kind === 'string' ? item.value : null))
      : null
  if (listed?.length !== names.length || !names.every(name => listed.includes(name)))
    return fail(`${at}/required does not list every property once`)
  const read: (readonly [string, Shape])[] = []
  for (const { key, value } of properties.entries) {
    const shape = shapeAt(value, `${at}/properties/${key}`)
    if ('failure' in shape) return shape
    read.push([key, shape.ok])
  }
  return succeed({ type: 'object', properties: read })
}

function scalarShape(schema: JsonObject, type: Scalar, at: string): Read {
  const allowed = member(schema, 'enum')
  if (allowed === undefined) return succeed({ type, allowed: null })
  if (
    allowed.kind !== 'array' ||
    allowed.items.length === 0 ||
    !allowed.items.every(item => scalarMisfit(type, item) === undefined)
  )
    return fail(`${at}/enum is not a list of values of its type`)
  return succeed({ type, allowed: allowed.items })
}

function shapeAt(schema: JsonValue | undefined, at: string): Read {
  if (schema?.kind !== 'object') return fail(`${at} is not a schema`)
  const type = typeOf(schema)
  if (type === undefined) return fail(`${at}/type is not a type`)
  const family = type === 'object' || type === 'array' ? type : 'scalar'
  const stray = schema.entries.find(entry => !KEYWORDS[family].includes(entry.key))
  if (stray !== undefined) return fail(`${at}/${stray.key} is not a keyword it takes`)
  const description = member(schema, 'description')
  if (description !== undefined && description.kind !== 'string')
    return fail(`${at}/description is not text`)
  if (type === 'object') return objectShape(schema, at)
  if (type !== 'array') return scalarShape(schema, type, at)
  const items = shapeAt(member(schema, 'items'), `${at}/items`)
  return 'failure' in items ? items : succeed({ type, items: items.ok })
}

function shapeOf(schema: JsonValue): Read {
  const at = 'the output schema'
  if (schema.kind !== 'object') return fail(`${at} is not a schema`)
  return typeOf(schema) === 'object' ? shapeAt(schema, at) : fail(`${at} is not of type object`)
}

/** Why a JSON Schema is no output schema a model call takes, saying where; null when it is one. */
export function outputSchemaDefect(schema: JsonValue): string | null {
  const read = shapeOf(schema)
  return 'failure' in read ? read.failure : null
}

function objectMisfit(
  shape: Extract<Shape, { type: 'object' }>,
  value: JsonValue,
  at: string,
): string | null {
  if (value.kind !== 'object') return `${at} is not an object`
  const extra = value.entries.find(entry => !shape.properties.some(([key]) => key === entry.key))
  if (extra !== undefined) return `${at}/${extra.key} is not a property`
  for (const [key, property] of shape.properties) {
    const given = member(value, key)
    if (given === undefined) return `${at}/${key} is missing`
    const misfit = misfitAt(property, given, `${at}/${key}`)
    if (misfit !== null) return misfit
  }
  return null
}

function misfitAt(shape: Shape, value: JsonValue, at: string): string | null {
  if (shape.type === 'object') return objectMisfit(shape, value, at)
  if (shape.type === 'array') {
    if (value.kind !== 'array') return `${at} is not a list`
    for (const [index, item] of value.items.entries()) {
      const misfit = misfitAt(shape.items, item, `${at}/${index}`)
      if (misfit !== null) return misfit
    }
    return null
  }
  const wrong = scalarMisfit(shape.type, value)
  if (wrong !== undefined) return `${at} ${wrong}`
  return shape.allowed === null || shape.allowed.some(item => plainOf(item) === plainOf(value))
    ? null
    : `${at} is none of the values allowed`
}

/** Where a value does not fit an output schema; null when it fits. A schema outside the subset fits nothing: its defect is the answer. */
export function outputMisfit(schema: JsonValue, value: JsonValue): string | null {
  const shape = shapeOf(schema)
  return 'failure' in shape ? shape.failure : misfitAt(shape.ok, value, 'the value')
}

const LIMITS = {
  maxBytes: 4_194_304,
  maxDepth: 64,
  maxItems: 65_536,
  maxMembers: 4096,
  maxStringLength: 4_194_304,
  maxNumberLength: 64,
}

function parsed(text: string | undefined): JsonValue | undefined {
  const read = text === undefined ? undefined : readJsonText(text, LIMITS)
  return read?.kind === 'ok' ? read.value : undefined
}

function written(value: unknown): string | undefined {
  try {
    return JSON.stringify(value)
  } catch {
    return undefined
  }
}

/** The output schema plain JSON data is, as a request carries it; or why it is none. */
export function readOutputSchema(value: unknown): Outcome<JsonValue, string> {
  const schema = parsed(written(value))
  if (schema === undefined) return fail('the output schema is not JSON data')
  const defect = outputSchemaDefect(schema)
  return defect === null ? succeed(schema) : fail(defect)
}

/** The value a reply is under its output schema: its text read as JSON and held to the schema. */
export function outputValueOf(schema: JsonValue, reply: string): Outcome<unknown, string> {
  const shape = shapeOf(schema)
  if ('failure' in shape) return shape
  const value = parsed(reply)
  if (value === undefined) return fail('the reply is not JSON')
  const misfit = misfitAt(shape.ok, value, 'the value')
  if (misfit !== null) return fail(`the reply does not fit its schema: ${misfit}`)
  const plain: unknown = JSON.parse(reply)
  return succeed(plain)
}
