import { type JsonValue, readJsonText } from '@omne-harness/json-text'
import type { Shape } from '@omne-harness/shape'
import { shapeDefect } from './shape.ts'

// A read-only projection, for printing one description of three writings. The schema keeps its own checking.
const LIMITS = {
  maxBytes: 4_194_304,
  maxDepth: 64,
  maxItems: 65_536,
  maxMembers: 4096,
  maxStringLength: 4_194_304,
  maxNumberLength: 64,
}

const member = (schema: JsonValue, key: string): JsonValue | undefined =>
  schema.kind === 'object' ? schema.entries.find(entry => entry.key === key)?.value : undefined

const plain = (value: JsonValue): string | number | boolean | null => {
  if (value.kind === 'number') return Number(value.lexeme)
  return 'value' in value ? (value.value as string | boolean) : null
}

function shapeAt(schema: JsonValue): Shape {
  const type = member(schema, 'type')
  const name = type?.kind === 'string' ? type.value : ''
  const said = member(schema, 'description')
  const says = said?.kind === 'string' ? { says: said.value } : {}
  const allowed = member(schema, 'enum')
  if (allowed?.kind === 'array' && allowed.items.length > 0)
    return {
      kind: 'literal',
      values: allowed.items
        .map(item => plain(item))
        .filter((value): value is string | number | boolean => value !== null),
      ...says,
    }
  if (name === 'object') {
    // The subset takes no optional property: its `required` lists every one of them.
    const properties = member(schema, 'properties')
    const entries = properties?.kind === 'object' ? properties.entries : []
    const fields = Object.fromEntries(
      entries.map(({ key, value }) => [key, { shape: shapeAt(value) }]),
    )
    return { kind: 'object', fields, ...says }
  }
  if (name === 'array') {
    const items = member(schema, 'items')
    return { kind: 'array', item: items === undefined ? { kind: 'json' } : shapeAt(items), ...says }
  }
  if (name === 'integer') return { kind: 'integer', ...says }
  if (name === 'number') return { kind: 'number', ...says }
  if (name === 'boolean') return { kind: 'boolean', ...says }
  if (name === 'null') return { kind: 'null', ...says }
  if (name === 'string') return { kind: 'text', ...says }
  return { kind: 'json', ...says }
}

/** The shape a schema of the subset reads as, for a description alone; null when it is no schema of the subset. */
export function shapeOfSchema(schema: unknown): Shape | null {
  let written: string
  try {
    written = JSON.stringify(schema) ?? 'null'
  } catch {
    return null
  }
  const read = readJsonText(written, LIMITS)
  if (read.kind !== 'ok') return null
  const words = { schema: 'the schema', text: 'the text' }
  if (shapeDefect(read.value, words) !== null) return null
  return shapeAt(read.value)
}
