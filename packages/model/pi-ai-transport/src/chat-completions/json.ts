import { isSealedJson, sealJson, type JsonEntry, type JsonValue } from '@omne-harness/json-text'

export function text(value: string): JsonValue {
  return { kind: 'string', value }
}

export function lexeme(value: string): JsonValue {
  return { kind: 'number', lexeme: value }
}

export function finite(value: number): JsonValue {
  if (!Number.isFinite(value)) throw new RangeError('a JSON number must be finite')
  return { kind: 'number', lexeme: JSON.stringify(value) }
}

export function bool(value: boolean): JsonValue {
  return { kind: 'boolean', value }
}

export function list(items: readonly JsonValue[]): JsonValue {
  return { kind: 'array', items }
}

function byKey(left: JsonEntry, right: JsonEntry): number {
  if (left.key < right.key) return -1
  return left.key > right.key ? 1 : 0
}

export function object(members: Readonly<Record<string, JsonValue | undefined>>): JsonValue {
  const entries: JsonEntry[] = []
  for (const [key, value] of Object.entries(members))
    if (value !== undefined) entries.push({ key, value })
  return { kind: 'object', entries: entries.toSorted(byKey) }
}

const sortedUnits = new WeakMap<JsonValue, JsonValue>()

/** The tree with each object's keys in order; a sealed unit is sorted once and stays a unit. */
export function sorted(value: JsonValue): JsonValue {
  if (!isSealedJson(value)) return sortedTree(value)
  const known = sortedUnits.get(value)
  if (known !== undefined) return known
  const made = sealJson(sortedTree(value))
  sortedUnits.set(value, made)
  return made
}

function sortedTree(value: JsonValue): JsonValue {
  switch (value.kind) {
    case 'array':
      return { kind: 'array', items: value.items.map(sorted) }
    case 'object':
      return {
        kind: 'object',
        entries: value.entries
          .map(entry => ({ key: entry.key, value: sorted(entry.value) }))
          .toSorted(byKey),
      }
    case 'null':
    case 'boolean':
    case 'string':
    case 'number':
      return value
    default: {
      const _exhaustive: never = value
      return _exhaustive
    }
  }
}
