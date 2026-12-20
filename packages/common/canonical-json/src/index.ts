import { createHash } from 'node:crypto'

export type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue }

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function isDenseArray(value: readonly unknown[]): boolean {
  const keys = Object.keys(value)
  return keys.length === value.length && keys.every((key, index) => key === String(index))
}

function hasOnlyDataProperties(value: object): boolean {
  return Reflect.ownKeys(value).every(key => {
    if (typeof key !== 'string') return false
    const descriptor = Object.getOwnPropertyDescriptor(value, key)
    return descriptor !== undefined && 'value' in descriptor && descriptor.enumerable === true
  })
}

function isStrictArray(value: readonly unknown[], ancestors: Set<object>): boolean {
  if (!isDenseArray(value)) return false
  ancestors.add(value)
  try {
    return value.every(item => isStrict(item, ancestors))
  } finally {
    ancestors.delete(value)
  }
}

function isStrict(value: unknown, ancestors: Set<object>): boolean {
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return value.isWellFormed()
  if (typeof value !== 'object' || ancestors.has(value)) return false
  if (Array.isArray(value)) return isStrictArray(value, ancestors)
  if (!isPlainObject(value) || !hasOnlyDataProperties(value)) return false
  ancestors.add(value)
  try {
    return Object.entries(value).every(
      ([key, item]) => key.isWellFormed() && isStrict(item, ancestors),
    )
  } finally {
    ancestors.delete(value)
  }
}

export function isStrictJson(value: unknown): value is CanonicalValue {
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

function write(value: CanonicalValue): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(write).join(',')}]`
  const object = value as { readonly [key: string]: CanonicalValue }
  const keys = Object.keys(object).sort()
  return `{${keys.map(key => `${JSON.stringify(key)}:${write(object[key] as CanonicalValue)}`).join(',')}}`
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
      if (!isDenseArray(value)) fail()
      const parts: string[] = []
      for (let index = 0; index < value.length; index += 1)
        parts.push(checked(value[index], ancestors))
      return `[${parts.join(',')}]`
    }
    if (!isPlainObject(value) || !hasOnlyDataProperties(value)) fail()
    const object = value as { readonly [key: string]: unknown }
    const keys = Object.keys(object).sort()
    const parts: string[] = []
    for (const key of keys) {
      if (!key.isWellFormed()) fail()
      parts.push(`${JSON.stringify(key)}:${checked(object[key], ancestors)}`)
    }
    return `{${parts.join(',')}}`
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

export function canonicalJsonOf(value: CanonicalValue): string {
  return write(value)
}

export function canonicalDigest(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex')}`
}
