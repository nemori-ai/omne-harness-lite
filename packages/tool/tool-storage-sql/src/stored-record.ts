import { isLasting } from '@omne-harness/canonical-json/record'
import type { LedgerRecord } from '@omne-harness/tool'

const OMIT = Symbol('omit')

function clonePrimitive(value: unknown): unknown {
  if (value === null) return null
  if (typeof value === 'number')
    return Number.isFinite(value) ? (Object.is(value, -0) ? 0 : value) : null
  if (typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'bigint') throw new TypeError('Do not know how to serialize a BigInt')
  return OMIT
}

function cloneArray(value: readonly unknown[]): unknown[] {
  const items: unknown[] = []
  for (let index = 0; index < value.length; index += 1) {
    const item = cloneJson(value[index])
    items.push(item === OMIT ? null : item)
  }
  return items
}

function cloneRecord(value: Readonly<Record<string, unknown>>): Record<string, unknown> {
  // Spread first: every key is then the copy's own, so writing `__proto__` does not reach the prototype.
  const copy: Record<string, unknown> = { ...value }
  for (const key of Object.keys(copy)) {
    const item = cloneJson(copy[key])
    if (item === OMIT) delete copy[key]
    else copy[key] = item
  }
  return copy
}

function cloneJson(value: unknown): unknown {
  if (value === null || typeof value !== 'object') return clonePrimitive(value)
  if (isLasting(value)) return value
  const toJSON = (value as { toJSON?: unknown }).toJSON
  if (typeof toJSON === 'function') return cloneJson((toJSON as () => unknown).call(value))
  return Array.isArray(value) ? cloneArray(value) : cloneRecord(value as Record<string, unknown>)
}

function deepFreeze<T>(value: T): T {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return value
  for (const member of Object.values(value)) deepFreeze(member)
  return Object.freeze(value)
}

/** The record as the ledger keeps it: JSON data frozen through, sharing the parts that could never change. */
export const stored = (record: LedgerRecord): LedgerRecord => {
  const cloned = cloneJson(record)
  if (cloned === OMIT) throw new TypeError('a ledger record is not JSON')
  return deepFreeze(cloned as LedgerRecord)
}

const textBytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8')

const partBytes = new WeakMap<object, number>()

const joinedBytes = (members: readonly number[]): number =>
  members.reduce((sum, each) => sum + each, 2 + Math.max(0, members.length - 1))

function lastingBytes(value: unknown): number {
  if (value === null || typeof value !== 'object') return textBytes(value)
  const known = partBytes.get(value)
  if (known !== undefined) return known
  const bytes = joinedBytes(
    Array.isArray(value)
      ? value.map(lastingBytes)
      : Object.entries(value).map(([key, held]) => textBytes(key) + 1 + lastingBytes(held)),
  )
  partBytes.set(value, bytes)
  return bytes
}

/** The bytes of the JSON text of a record. */
export const bytesOfRecord = (record: LedgerRecord): number =>
  isLasting(record) ? lastingBytes(record) : textBytes(record)
