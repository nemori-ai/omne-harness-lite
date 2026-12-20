import { createHash } from 'node:crypto'
import { createCanonicalOperator } from './native-operator.ts'
import { writeCanonicalTs } from './ts-canonical.ts'

export type CanonicalValue =
  | null
  | boolean
  | number
  | string
  | readonly CanonicalValue[]
  | { readonly [key: string]: CanonicalValue }

const NATIVE_ARRAY_THRESHOLD = 64
const NATIVE_OBJECT_KEYS_THRESHOLD = 16

function isPlainObject(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function hasValidArrayElement(
  value: readonly unknown[],
  index: number,
  ancestors: Set<object>,
): boolean {
  const descriptor = Object.getOwnPropertyDescriptor(value, index)
  return (
    descriptor !== undefined &&
    descriptor.enumerable === true &&
    'value' in descriptor &&
    isStrict(descriptor.value, ancestors)
  )
}

function isStrictArray(value: readonly unknown[], ancestors: Set<object>): boolean {
  if (Object.getOwnPropertySymbols(value).length > 0) return false
  if (Object.getOwnPropertyNames(value).length !== value.length + 1) return false
  ancestors.add(value)
  try {
    for (let index = 0; index < value.length; index += 1) {
      if (!hasValidArrayElement(value, index, ancestors)) return false
    }
    return true
  } finally {
    ancestors.delete(value)
  }
}

function hasValidObjectMember(value: object, key: string, ancestors: Set<object>): boolean {
  if (!key.isWellFormed()) return false
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  return descriptor !== undefined && 'value' in descriptor && isStrict(descriptor.value, ancestors)
}

function isStrictObject(value: object, ancestors: Set<object>): boolean {
  if (!isPlainObject(value) || Object.getOwnPropertySymbols(value).length > 0) return false
  const keys = Object.keys(value)
  if (Object.getOwnPropertyNames(value).length !== keys.length) return false
  ancestors.add(value)
  try {
    for (let index = 0; index < keys.length; index += 1) {
      if (!hasValidObjectMember(value, keys[index]!, ancestors)) return false
    }
    return true
  } finally {
    ancestors.delete(value)
  }
}

function isStrict(value: unknown, ancestors: Set<object>): boolean {
  if (value === null || typeof value === 'boolean') return true
  if (typeof value === 'number') return Number.isFinite(value)
  if (typeof value === 'string') return value.isWellFormed()
  if (typeof value !== 'object' || ancestors.has(value)) return false
  return Array.isArray(value) ? isStrictArray(value, ancestors) : isStrictObject(value, ancestors)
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

function checkedArray(value: readonly unknown[], ancestors: Set<object>): string {
  if (Object.getOwnPropertySymbols(value).length > 0) fail()
  if (Object.getOwnPropertyNames(value).length !== value.length + 1) fail()
  let out = '['
  for (let index = 0; index < value.length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, index)
    if (descriptor === undefined || descriptor.enumerable !== true || !('value' in descriptor))
      fail()
    if (index > 0) out += ','
    out += checkedTs(descriptor.value, ancestors)
  }
  return `${out}]`
}

function checkedObject(value: object, ancestors: Set<object>): string {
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
    out += `${JSON.stringify(key)}:${checkedTs(descriptor.value, ancestors)}`
  }
  return `${out}}`
}

function checkedTs(value: unknown, ancestors: Set<object>): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : fail()
  if (typeof value === 'string') return value.isWellFormed() ? JSON.stringify(value) : fail()
  if (typeof value !== 'object' || ancestors.has(value)) fail()
  ancestors.add(value)
  try {
    return Array.isArray(value) ? checkedArray(value, ancestors) : checkedObject(value, ancestors)
  } finally {
    ancestors.delete(value)
  }
}

function sha256Digest(text: string): string {
  return `sha256:${createHash('sha256').update(text, 'utf8').digest('hex')}`
}

const operator = createCanonicalOperator({
  canonicalizeValidatedText: rawJson => writeCanonicalTs(JSON.parse(rawJson) as CanonicalValue),
  digestValidatedText: rawJson =>
    sha256Digest(writeCanonicalTs(JSON.parse(rawJson) as CanonicalValue)),
})

function looksLargeRoot(value: unknown): boolean {
  if (typeof value !== 'object' || value === null) return false
  if (Array.isArray(value)) return value.length >= NATIVE_ARRAY_THRESHOLD
  return Object.keys(value).length >= NATIVE_OBJECT_KEYS_THRESHOLD
}

export function canonicalJson(value: unknown): string {
  try {
    if (operator.kind === 'native' && looksLargeRoot(value)) {
      if (!isStrict(value, new Set())) fail()
      return operator.canonicalizeValidatedText(JSON.stringify(value))
    }
    return checkedTs(value, new Set())
  } catch (error) {
    if (error instanceof RangeError) throw new TypeError('value is not strict JSON')
    throw error
  }
}

export function canonicalJsonOf(value: CanonicalValue): string {
  if (operator.kind === 'native' && looksLargeRoot(value))
    return operator.canonicalizeValidatedText(JSON.stringify(value))
  return writeCanonicalTs(value)
}

export function canonicalDigest(value: unknown): string {
  try {
    if (operator.kind === 'native' && looksLargeRoot(value)) {
      if (!isStrict(value, new Set())) fail()
      return operator.digestValidatedText(JSON.stringify(value))
    }
    return sha256Digest(checkedTs(value, new Set()))
  } catch (error) {
    if (error instanceof RangeError) throw new TypeError('value is not strict JSON')
    throw error
  }
}
