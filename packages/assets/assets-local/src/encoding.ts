import { createHash } from 'node:crypto'
import canonicalize from 'canonicalize'
import type { DomainRef, JsonValue, SqlIdentity } from '@omne-harness/sql-contract'
export function canonical(value: unknown): string {
  const encoded = canonicalize(value)
  if (encoded === undefined) throw new TypeError('Expected JSON value')
  return encoded
}
export function json(value: unknown): JsonValue {
  return JSON.parse(canonical(value))
}
export function digest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex')
}
export function equal(left: unknown, right: unknown): boolean {
  return canonical(left) === canonical(right)
}
export function identity(domain: DomainRef, operationId: string): SqlIdentity {
  return {
    ...domain,
    operation: 'assets.mutate',
    protocolVersion: '2',
    operationKey: digest(operationId),
  }
}
export function scopeRef(domain: DomainRef): string | null {
  return domain.scope.kind === 'tenant' ? domain.scope.tenant : null
}
// How deep a record may nest is the storage's to say (maxJsonDepth); this bound only keeps the walk off a runaway
// nesting. A body kept as a tree takes three levels per level of its JSON, so a smaller bound refuses bodies a category allows.
const MAX_NESTING = 256

const BUDGET = { nodes: 50_000, bytes: 1024 * 1024 }
/** What one view may hand on: the most targets it can name, each with what it declares. */
export const VIEW_BUDGET = { nodes: 200_000, bytes: 2 * 1024 * 1024 }

export function withinBudget(value: unknown, budget = BUDGET): boolean {
  const active = new Set<object>()
  let nodes = 0,
    bytes = 0
  function visit(item: unknown, depth: number): boolean {
    if (++nodes > budget.nodes || depth > MAX_NESTING) return false
    if (typeof item === 'string') {
      bytes += Buffer.byteLength(item)
      return bytes <= budget.bytes
    }
    if (item === null || typeof item === 'boolean') return true
    if (typeof item === 'number') return Number.isFinite(item)
    if (typeof item !== 'object' || active.has(item)) return false
    active.add(item)
    const valid = Object.entries(item).every(
      ([key, child]) => visit(key, depth + 1) && visit(child, depth + 1),
    )
    active.delete(item)
    return valid
  }
  return visit(value, 0) && Buffer.byteLength(canonical(value)) <= budget.bytes
}
