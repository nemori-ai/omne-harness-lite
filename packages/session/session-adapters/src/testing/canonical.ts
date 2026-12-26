import { objectText } from '@omne-harness/canonical-json/record'

const keptValues = new WeakSet<object>()
const keptForms = new WeakMap<object, string>()

function formOfArray(value: readonly unknown[]): string {
  let form = '['
  for (let index = 0; index < value.length; index += 1) {
    if (index > 0) form += ','
    if (index in value) form += canonical(value[index])
  }
  return `${form}]`
}

function formOf(value: object): string {
  if (ArrayBuffer.isView(value)) {
    return `bytes(${[...new Uint8Array(value.buffer, value.byteOffset, value.byteLength)].join(',')})`
  }
  if (Array.isArray(value)) return formOfArray(value)
  if (value instanceof Set) return `set(${[...value].map(canonical).sort().join(',')})`
  return objectText(value, member => (member === undefined ? undefined : canonical(member)))
}

export function canonical(value: unknown): string {
  if (value === undefined) return 'undefined'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  return keptValues.has(value) ? canonicalOfKept(value) : formOf(value)
}

// A value that is kept and never changed in place has one canonical form: it is computed once.
export function canonicalOfKept(value: object): string {
  let form = keptForms.get(value)
  if (form === undefined) {
    form = formOf(value)
    keptForms.set(value, form)
  }
  return form
}

function plain(value: object): boolean {
  if (Array.isArray(value)) return true
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function keeps(value: unknown): boolean {
  if (value === null || typeof value !== 'object') return true
  if (keptValues.has(value)) return true
  if (!plain(value)) return false
  let whole = true
  for (const member of Object.values(value)) whole = keeps(member) && whole
  if (!whole) return false
  Object.freeze(value)
  keptValues.add(value)
  return true
}

// Keeps a value: its arrays and plain objects are frozen where they are, so no one changes them in place.
// What holds bytes or a set stays as it was, and so does everything that contains it.
export function keep<T>(value: T): T {
  keeps(value)
  return value
}

export function isKept(value: unknown): boolean {
  return value === null || typeof value !== 'object' || keptValues.has(value)
}

// A copy that shares the kept values in it: they cannot change, so the copy needs none of its own.
export function copySharingKept<T>(value: T): T {
  if (isKept(value)) return value
  if (Array.isArray(value)) return value.map(copySharingKept) as T
  if (!plain(value as object)) return structuredClone(value)
  return Object.fromEntries(
    Object.entries(value as object).map(([key, member]) => [key, copySharingKept(member)]),
  ) as T
}
