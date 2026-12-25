import { isLasting } from '@omne-harness/canonical-json/record'
import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

export type ShapeRejection = Readonly<{ field: string; reason: string }>
export type Checked<T> = Outcome<T, ShapeRejection>
export type Check<T> = (value: unknown, at: string) => Checked<T>
type Checks = Readonly<Record<string, Check<unknown>>>
type Checked_<C> = C extends Check<infer T> ? T : never
type Fields<C extends Checks> = { readonly [K in keyof C]: Checked_<C[K]> }

export function reject(field: string, reason: string): Checked<never> {
  return fail({ field, reason })
}

export function member(at: string, key: string): string {
  return at === '' ? key : `${at}.${key}`
}

export function item(at: string, index: number): string {
  return `${at}[${index}]`
}

export function judgeAt<T>(check: Check<T>, value: unknown, root: string): Checked<T> {
  const checked = check(value, '')
  if ('ok' in checked || checked.failure.field !== '') return checked
  return reject(root, checked.failure.reason)
}

export function judgeUnknown<T>(check: Check<T>, value: unknown, root: string): Checked<T> {
  try {
    return judgeAt(check, value, root)
  } catch {
    return reject(root, 'unreadable')
  }
}

type Slot =
  | Readonly<{ kind: 'absent' }>
  | Readonly<{ kind: 'accessor' }>
  | Readonly<{ kind: 'value'; value: unknown }>

export function slot(value: object, key: PropertyKey): Slot {
  const descriptor = Object.getOwnPropertyDescriptor(value, key)
  if (descriptor === undefined) return { kind: 'absent' }
  if (!('value' in descriptor)) return { kind: 'accessor' }
  return { kind: 'value', value: descriptor.value }
}

export function inheritedSlot(value: object, key: PropertyKey): Slot {
  for (let holder: object | null = value; holder !== null; holder = Object.getPrototypeOf(holder)) {
    const read = slot(holder, key)
    if (read.kind !== 'absent') return read
  }
  return { kind: 'absent' }
}

export function isPlainObject(value: unknown): value is object {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const prototype: unknown = Object.getPrototypeOf(value)
  return prototype === Object.prototype || prototype === null
}

function describeKey(key: PropertyKey): string {
  return typeof key === 'string' ? key : `[${String(key)}]`
}

function readFields(
  value: object,
  at: string,
  checks: Checks,
  out: Record<string, unknown>,
  required: boolean,
): ShapeRejection | undefined {
  for (const [key, check] of Object.entries(checks)) {
    const field = member(at, key)
    const read = slot(value, key)
    if (read.kind === 'absent') {
      if (required) return { field, reason: 'missing' }
      continue
    }
    if (read.kind === 'accessor') return { field, reason: 'accessor' }
    const checked = check(read.value, field)
    if ('failure' in checked) return checked.failure
    out[key] = checked.ok
  }
  return undefined
}

export function record<R extends Checks, O extends Checks = Readonly<Record<never, never>>>(
  required: R,
  optional?: O,
): Check<Fields<R> & Partial<Fields<O>>> {
  const allowed = new Set([...Object.keys(required), ...Object.keys(optional ?? {})])
  return (value, at) => {
    if (!isPlainObject(value)) return reject(at, 'type')
    const out: Record<string, unknown> = {}
    const failure =
      readFields(value, at, required, out, true) ??
      readFields(value, at, optional ?? {}, out, false)
    if (failure !== undefined) return fail(failure)
    for (const key of Reflect.ownKeys(value))
      if (typeof key !== 'string' || !allowed.has(key))
        return reject(member(at, describeKey(key)), 'unknown-field')
    return succeed(Object.freeze(out) as Fields<R> & Partial<Fields<O>>)
  }
}

export function variant<B extends Checks>(
  tag: string,
  branches: B,
): Check<{ [K in keyof B]: Checked_<B[K]> }[keyof B]> {
  return (value, at) => {
    if (!isPlainObject(value)) return reject(at, 'type')
    const read = slot(value, tag)
    const field = member(at, tag)
    if (read.kind === 'absent') return reject(field, 'missing')
    if (read.kind === 'accessor') return reject(field, 'accessor')
    if (typeof read.value !== 'string' || !Object.hasOwn(branches, read.value))
      return reject(field, 'value')
    const branch = branches[read.value]
    if (branch === undefined) return reject(field, 'value')
    return branch(value, at) as Checked<{ [K in keyof B]: Checked_<B[K]> }[keyof B]>
  }
}

export function literal<const L extends readonly string[]>(...values: L): Check<L[number]> {
  return (value, at) => {
    for (const candidate of values) if (value === candidate) return succeed(candidate)
    return reject(at, typeof value === 'string' ? 'value' : 'type')
  }
}

export const text: Check<string> = (value, at) =>
  typeof value === 'string' ? succeed(value) : reject(at, 'type')

export const filled: Check<string> = (value, at) => {
  if (typeof value !== 'string') return reject(at, 'type')
  return value.length > 0 ? succeed(value) : reject(at, 'empty')
}

export const nonBlank: Check<string> = (value, at) => {
  if (typeof value !== 'string') return reject(at, 'type')
  return value.trim().length > 0 ? succeed(value) : reject(at, 'blank')
}

export const oneLine: Check<string> = (value, at) => {
  const checked = nonBlank(value, at)
  if ('failure' in checked) return checked
  return /[\r\n\u2028\u2029]/u.test(checked.ok) ? reject(at, 'multiline') : checked
}

const DECIMAL = /^(0|[1-9][0-9]*)$/u

export const decimal: Check<string> = (value, at) => {
  if (typeof value !== 'string') return reject(at, 'type')
  return DECIMAL.test(value) ? succeed(value) : reject(at, 'decimal')
}

export const positiveSafeInteger: Check<number> = (value, at) => {
  if (typeof value !== 'number') return reject(at, 'type')
  return Number.isSafeInteger(value) && value > 0 ? succeed(value) : reject(at, 'range')
}

export const yes: Check<true> = (value, at) =>
  value === true ? succeed(true) : reject(at, typeof value === 'boolean' ? 'value' : 'type')

export const bool: Check<boolean> = (value, at) =>
  typeof value === 'boolean' ? succeed(value) : reject(at, 'type')

export function nullable<T>(check: Check<T>): Check<T | null> {
  return (value, at) => (value === null ? succeed(null) : check(value, at))
}

export function list<T>(check: Check<T>): Check<readonly T[]> {
  return (value, at) => {
    if (!Array.isArray(value)) return reject(at, 'type')
    const out: T[] = []
    for (let index = 0; index < value.length; index += 1) {
      const read = slot(value, index)
      const field = item(at, index)
      if (read.kind === 'absent') return reject(field, 'missing')
      if (read.kind === 'accessor') return reject(field, 'accessor')
      const checked = check(read.value, field)
      if ('failure' in checked) return checked
      out.push(checked.ok)
    }
    return succeed(Object.freeze(out))
  }
}

export function refine<T>(
  check: Check<T>,
  rule: (value: T, at: string) => ShapeRejection | undefined,
): Check<T> {
  return (value, at) => {
    const checked = check(value, at)
    if ('failure' in checked) return checked
    const failure = rule(checked.ok, at)
    return failure === undefined ? checked : fail(failure)
  }
}

/** What the check made cannot change and holds nothing the check would drop: judged again, it answers itself. */
export function once<T extends object>(check: Check<T>, made?: (value: T) => void): Check<T> {
  const answered = new WeakSet<object>()
  return (value, at) => {
    if (typeof value === 'object' && value !== null && answered.has(value))
      return succeed(value as T)
    const checked = check(value, at)
    if ('failure' in checked || !isLasting(checked.ok)) return checked
    answered.add(checked.ok)
    made?.(checked.ok)
    return checked
  }
}

export function nonEmpty<T>(check: Check<readonly T[]>): Check<readonly T[]> {
  return refine(check, (values, at) =>
    values.length === 0 ? { field: at, reason: 'empty' } : undefined,
  )
}

export function unique<T>(
  check: Check<readonly T[]>,
  key: (value: T) => string,
  suffix = '',
): Check<readonly T[]> {
  return refine(check, (values, at) => {
    const index = firstRepeat(values.map(key))
    if (index < 0) return undefined
    const field = suffix === '' ? item(at, index) : member(item(at, index), suffix)
    return { field, reason: 'duplicate' }
  })
}

export function firstRepeat(values: readonly string[]): number {
  const seen = new Set<string>()
  for (const [index, value] of values.entries()) {
    if (seen.has(value)) return index
    seen.add(value)
  }
  return -1
}

export function identity<T>(
  decode: (text: unknown) => Outcome<T, Readonly<{ reason: string }>>,
): Check<T> {
  return (value, at) => {
    const decoded = decode(value)
    return 'ok' in decoded ? decoded : reject(at, decoded.failure.reason)
  }
}

export function describeRejection(rejection: ShapeRejection): string {
  return `${rejection.field}: ${rejection.reason}`
}

export const nonNegativeSafeInteger: Check<number> = (value, at) => {
  if (typeof value !== 'number') return reject(at, 'type')
  return Number.isSafeInteger(value) && value >= 0 ? succeed(value) : reject(at, 'range')
}

/** A text of at most so many code points. */
export const within =
  (limit: number, check: Check<string>): Check<string> =>
  (value, at) => {
    const checked = check(value, at)
    if ('failure' in checked) return checked
    return [...checked.ok].length > limit ? reject(at, 'too-long') : checked
  }
