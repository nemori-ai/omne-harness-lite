import { createHash } from 'node:crypto'
import {
  canonicalJson as canonicalStrict,
  canonicalJsonOf,
  isStrictJson as isStrict,
} from '@omne-harness/canonical-json'
import type { JsonValue } from '@omne-harness/sql-contract'

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function utf8Length(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

export function isStrictJson(value: unknown): value is JsonValue {
  return isStrict(value)
}

export function canonicalJson(value: unknown): string {
  return canonicalStrict(value)
}

/** The canonical text of a value already judged strict JSON. */
export const writeJson = (value: JsonValue): string => canonicalJsonOf(value as never)

export function jsonShape(value: JsonValue): Readonly<{ depth: number }> {
  let depth = 0
  const pending: [JsonValue, number][] = [[value, 1]]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const [item, level] = next
    if (typeof item !== 'object' || item === null) continue
    depth = Math.max(depth, level)
    const children = Array.isArray(item)
      ? (item as readonly JsonValue[])
      : Object.values(item as { readonly [key: string]: JsonValue })
    for (const child of children) pending.push([child, level + 1])
  }
  return { depth }
}
