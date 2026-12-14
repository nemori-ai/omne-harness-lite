import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

export const TITLE_MAX = 256
export const TEXT_MAX = 4096
export const OPTION_LIMIT = 4

export function codePoints(value: string): number {
  return [...value].length
}
export function validText(value: string, max: number): boolean {
  return value.isWellFormed() && value.trim().length > 0 && codePoints(value) <= max
}
export const invalidField = (path: string) => `invalid-field:${path}`
export const distinct = (items: readonly string[]) => new Set(items).size === items.length

export type Shape<T> = Outcome<T, string>
type Member = readonly ['required' | 'optional', 'text' | 'flag' | 'list']
const holds = {
  text: (value: unknown) => typeof value === 'string',
  flag: (value: unknown) => typeof value === 'boolean',
  list: (value: unknown) => Array.isArray(value),
}

/** Reads an object that has the named members and no other, each of its kind. The first member out of place is the failure. */
export function closedObject(
  value: unknown,
  at: string,
  members: Readonly<Record<string, Member>>,
): Shape<Readonly<Record<string, unknown>>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return fail(invalidField(at === '' ? 'params' : at))
  const record = value as Readonly<Record<string, unknown>>
  const path = (key: string) => (at === '' ? key : `${at}.${key}`)
  const extra = Object.keys(record).find(key => !Object.hasOwn(members, key))
  if (extra !== undefined) return fail(invalidField(path(extra)))
  for (const [key, [presence, kind]] of Object.entries(members)) {
    const member = record[key]
    if (member === undefined ? presence === 'required' : !holds[kind](member))
      return fail(invalidField(path(key)))
  }
  return succeed(record)
}

/** Reads every item of a list with `read`; the first failure is the failure of the list. */
export function eachOf<I, T>(
  items: readonly I[],
  read: (item: I, index: number) => Shape<T>,
): Shape<readonly T[]> {
  const taken: T[] = []
  for (const [index, item] of items.entries()) {
    const one = read(item, index)
    if ('failure' in one) return one
    taken.push(one.ok)
  }
  return succeed(taken)
}

export const textSchema = (max: number) => ({ type: 'string', minLength: 1, maxLength: max })
