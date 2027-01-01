import { fail, succeed, type Outcome } from '@omne-harness/operation-result'

export type Plain = Readonly<Record<string, unknown>>
export type Read<T> = Outcome<T, string>

export function isPlain(value: unknown): value is Plain {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function fields(value: unknown, keys: readonly string[], what: string): Read<Plain> {
  if (!isPlain(value)) return fail(`${what} is not an object`)
  const extra = Object.keys(value).find(key => !keys.includes(key))
  return extra === undefined ? succeed(value) : fail(`${what} has the field "${extra}"`)
}

export function text(value: unknown, what: string): Read<string> {
  return typeof value === 'string' && value !== '' ? succeed(value) : fail(`${what} is not text`)
}

export function whole(value: unknown, least: number, what: string): Read<number> {
  return Number.isSafeInteger(value) && (value as number) >= least
    ? succeed(value as number)
    : fail(`${what} is not a whole number from ${least}`)
}

export function each<T>(value: unknown, read: (item: unknown) => Read<T>, what: string): Read<T[]> {
  if (!Array.isArray(value)) return fail(`${what} is not a list`)
  const items: T[] = []
  for (const item of value) {
    const one = read(item)
    if (!('ok' in one)) return one
    items.push(one.ok)
  }
  return succeed(items)
}

export function oneOf<T extends string>(
  value: unknown,
  allowed: readonly T[],
  what: string,
): Read<T> {
  return allowed.includes(value as T) ? succeed(value as T) : fail(`${what} is unknown`)
}

export function identity<T>(
  read: (value: unknown) => Outcome<T, unknown>,
  value: unknown,
  what: string,
) {
  const decoded = read(value)
  return 'ok' in decoded ? succeed(decoded.ok) : fail(`${what} is not an identity`)
}

/** A request refused before it was sent, with what every failure holds beside it. */
export function refusedRequest<C extends object>(
  value: unknown,
  common: C,
): Read<Readonly<{ kind: 'request-rejected'; field: string; reason: string }> & C> {
  const read = fields(value, ['kind', 'field', 'reason', ...Object.keys(common)], 'the failure')
  if (!('ok' in read)) return read
  const field = text(read.ok['field'], 'the field of the request')
  if (!('ok' in field)) return field
  const reason = text(read.ok['reason'], 'the reason of the refusal')
  return 'ok' in reason
    ? succeed({ kind: 'request-rejected', field: field.ok, reason: reason.ok, ...common })
    : reason
}
