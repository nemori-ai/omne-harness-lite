import type { JsonValue } from './types.ts'

const sealed = new WeakSet<object>()

function freeze(node: JsonValue): void {
  if (node.kind === 'array') Object.freeze(node.items)
  if (node.kind === 'object') {
    for (const entry of node.entries) Object.freeze(entry)
    Object.freeze(node.entries)
  }
  Object.freeze(node)
}

export function sealJson<T extends JsonValue>(value: T): T {
  if (sealed.has(value)) return value
  const open = new Set<JsonValue>()
  const done = new Set<JsonValue>()
  const pending: { node: JsonValue; entered: boolean }[] = [{ node: value, entered: false }]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { node } = next
    if (next.entered) {
      open.delete(node)
      done.add(node)
      continue
    }
    if (open.has(node)) throw new TypeError('value is not a json-text tree: it has a cycle')
    if (sealed.has(node) || done.has(node)) continue
    open.add(node)
    pending.push({ node, entered: true })
    if (node.kind === 'array') {
      for (const child of node.items) pending.push({ node: child, entered: false })
    } else if (node.kind === 'object') {
      for (const entry of node.entries) pending.push({ node: entry.value, entered: false })
    }
  }
  for (const node of done) {
    freeze(node)
    sealed.add(node)
  }
  return value
}

export function isSealedJson(value: JsonValue): boolean {
  return sealed.has(value)
}
