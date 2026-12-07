import {
  readJsonText,
  writeJsonText,
  type JsonLimits,
  type JsonValue,
} from '@omne-harness/json-text'

export type FieldKind = 'text' | 'number' | 'boolean'
export type FieldSpec = Readonly<{ name: string; kind: FieldKind; required: boolean; hint: string }>
export type Built = Readonly<{ ok: JsonValue }> | Readonly<{ problem: string }>

const LIMITS: JsonLimits = {
  maxBytes: 1_048_576,
  maxDepth: 64,
  maxItems: 100_000,
  maxMembers: 10_000,
  maxStringLength: 1_048_576,
  maxNumberLength: 100,
}

type Plain = null | boolean | number | string | readonly Plain[] | { readonly [key: string]: Plain }

export const plainOf = (value: JsonValue): Plain => JSON.parse(writeJsonText(value)) as Plain
export const jsonText = (value: JsonValue): string => JSON.stringify(plainOf(value), null, 2)

function treeOf(value: Plain): Built {
  const read = readJsonText(JSON.stringify(value), LIMITS)
  return read.kind === 'ok' ? { ok: read.value } : { problem: '参数太大或不是 JSON。' }
}

const KINDS: Readonly<Record<string, FieldKind>> = {
  string: 'text',
  number: 'number',
  integer: 'number',
  boolean: 'boolean',
}

/** The fields of a parameters schema an object of plain values describes; an optional one that is no plain value is left out. Null when it is no such object or requires one that is not plain, and JSON is typed. */
export function fieldsOf(parameters: JsonValue): readonly FieldSpec[] | null {
  const schema = plainOf(parameters) as Readonly<Record<string, Plain>> | null
  const properties = schema?.['properties']
  if (schema?.['type'] !== 'object' || typeof properties !== 'object' || properties === null)
    return null
  const required = Array.isArray(schema['required']) ? (schema['required'] as Plain[]) : []
  const fields: FieldSpec[] = []
  for (const [name, property] of Object.entries(properties as Record<string, Plain>)) {
    const described = property as Readonly<Record<string, Plain>> | null
    const kind = KINDS[String(described?.['type'])]
    if (kind === undefined) {
      if (required.includes(name)) return null
      continue
    }
    const hint = typeof described?.['description'] === 'string' ? described['description'] : ''
    fields.push({ name, kind, required: required.includes(name), hint })
  }
  return fields
}

function valueOf(field: FieldSpec, text: string): Plain | undefined {
  if (field.kind === 'text') return text
  if (field.kind === 'boolean') return text === 'true'
  const number = Number(text)
  return Number.isFinite(number) ? number : undefined
}

/** The input of an operation from what a person typed into its fields: an empty field that is not required is left out. */
export function inputOfFields(
  fields: readonly FieldSpec[],
  typed: Readonly<Record<string, string>>,
): Built {
  const input: Record<string, Plain> = {}
  for (const field of fields) {
    const text = typed[field.name] ?? ''
    if (text === '' && field.kind !== 'boolean') {
      if (field.required) return { problem: `「${field.name}」要填。` }
      continue
    }
    const value = valueOf(field, text)
    if (value === undefined) return { problem: `「${field.name}」要填一个数。` }
    input[field.name] = value
  }
  return treeOf(input)
}

export function inputOfJson(text: string): Built {
  try {
    return treeOf(JSON.parse(text === '' ? '{}' : text) as Plain)
  } catch {
    return { problem: '参数不是 JSON。' }
  }
}
