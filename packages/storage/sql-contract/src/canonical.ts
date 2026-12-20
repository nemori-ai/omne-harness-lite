import { createHash } from 'node:crypto'
import type { JsonValue } from './types.ts'

export function sha256Hex(text: string): string {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function utf8Length(text: string): number {
  return Buffer.byteLength(text, 'utf8')
}

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isStrict(value: unknown, ancestors: Set<object>): boolean {
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return value.isWellFormed()
  if (typeof value !== 'object' || ancestors.has(value)) return false
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      if (Object.getOwnPropertySymbols(value).length > 0) return false
      if (Object.getOwnPropertyNames(value).length !== value.length + 1) return false
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index)
        if (
          descriptor === undefined ||
          descriptor.enumerable !== true ||
          !('value' in descriptor) ||
          !isStrict(descriptor.value, ancestors)
        )
          return false
      }
      return true
    }
    if (!isPlainObject(value) || Object.getOwnPropertySymbols(value).length > 0) return false
    const keys = Object.keys(value)
    if (Object.getOwnPropertyNames(value).length !== keys.length) return false
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!
      if (!key.isWellFormed()) return false
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (
        descriptor === undefined ||
        !('value' in descriptor) ||
        !isStrict(descriptor.value, ancestors)
      )
        return false
    }
    return true
  } finally {
    ancestors.delete(value)
  }
}

export function isStrictJson(value: unknown): value is JsonValue {
  try {
    return isStrict(value, new Set())
  } catch (error) {
    if (error instanceof RangeError) return false
    throw error
  }
}

function fail(): never {
  throw new TypeError('value is not strict JSON')
}

function checked(value: unknown, ancestors: Set<object>): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : fail()
  if (typeof value === 'string') return value.isWellFormed() ? JSON.stringify(value) : fail()
  if (typeof value !== 'object' || ancestors.has(value)) fail()
  ancestors.add(value)
  try {
    if (Array.isArray(value)) {
      if (Object.getOwnPropertySymbols(value).length > 0) fail()
      if (Object.getOwnPropertyNames(value).length !== value.length + 1) fail()
      let out = '['
      for (let index = 0; index < value.length; index += 1) {
        const descriptor = Object.getOwnPropertyDescriptor(value, index)
        if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor))
          fail()
        if (index > 0) out += ','
        out += checked(descriptor.value, ancestors)
      }
      return `${out}]`
    }
    if (!isPlainObject(value) || Object.getOwnPropertySymbols(value).length > 0) fail()
    const keys = Object.keys(value)
    if (Object.getOwnPropertyNames(value).length !== keys.length) fail()
    keys.sort()
    let out = '{'
    for (let index = 0; index < keys.length; index += 1) {
      const key = keys[index]!
      if (!key.isWellFormed()) fail()
      const descriptor = Object.getOwnPropertyDescriptor(value, key)
      if (descriptor === undefined || !('value' in descriptor)) fail()
      if (index > 0) out += ','
      out += `${JSON.stringify(key)}:${checked(descriptor.value, ancestors)}`
    }
    return `${out}}`
  } finally {
    ancestors.delete(value)
  }
}

export function canonicalJson(value: unknown): string {
  try {
    return checked(value, new Set())
  } catch (error) {
    if (error instanceof RangeError) throw new TypeError('value is not strict JSON')
    throw error
  }
}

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
