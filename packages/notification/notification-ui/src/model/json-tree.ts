import type { JsonValue } from '@omne-harness/json-text'

/** A JSON tree of the protocol as the plain value it stands for. */
export function plainOf(tree: JsonValue): unknown {
  switch (tree.kind) {
    case 'null':
      return null
    case 'boolean':
    case 'string':
      return tree.value
    case 'number':
      return Number(tree.lexeme)
    case 'array':
      return tree.items.map(plainOf)
    case 'object':
      return Object.fromEntries(tree.entries.map(entry => [entry.key, plainOf(entry.value)]))
  }
}

/** A plain value as a JSON tree. A value JSON has no form for is refused. */
export function treeOf(value: unknown): JsonValue {
  if (value === null) return { kind: 'null' }
  if (typeof value === 'boolean') return { kind: 'boolean', value }
  if (typeof value === 'string') return { kind: 'string', value }
  if (typeof value === 'number' && Number.isFinite(value))
    return { kind: 'number', lexeme: JSON.stringify(value) }
  if (Array.isArray(value)) return { kind: 'array', items: value.map(treeOf) }
  if (typeof value === 'object')
    return {
      kind: 'object',
      entries: Object.entries(value).map(([key, item]) => ({ key, value: treeOf(item) })),
    }
  throw new TypeError(`no JSON form for a ${typeof value}`)
}
