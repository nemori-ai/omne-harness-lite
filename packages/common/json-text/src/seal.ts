import type { JsonValue } from './types.ts'

const sealed = new WeakSet<object>()

function childrenOf(node: object): readonly unknown[] {
  const items: unknown = Reflect.get(node, 'items')
  if (Array.isArray(items)) return [items, ...items]
  const entries: unknown = Reflect.get(node, 'entries')
  if (!Array.isArray(entries)) return []
  return [
    entries,
    ...entries.flatMap((entry: unknown) =>
      typeof entry === 'object' && entry !== null ? [entry, Reflect.get(entry, 'value')] : [],
    ),
  ]
}

/** Freezes a tree all the way down and marks it as one unit, whose text is written once. */
export function sealJson<T extends JsonValue>(value: T): T {
  if (sealed.has(value)) return value
  const open = new Set<object>()
  const done = new Set<object>()
  const pending: { node: object; entered: boolean }[] = [{ node: value, entered: false }]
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
    for (const child of childrenOf(node))
      if (typeof child === 'object' && child !== null) pending.push({ node: child, entered: false })
  }
  for (const node of done) Object.freeze(node)
  sealed.add(value)
  return value
}

export function isSealedJson(value: JsonValue): boolean {
  return sealed.has(value)
}
