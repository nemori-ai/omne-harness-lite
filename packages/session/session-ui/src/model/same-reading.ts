type Plain = Readonly<Record<string, unknown>>

const isPlain = (value: unknown): value is Plain => {
  if (typeof value !== 'object' || value === null) return false
  const proto: unknown = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

/** Whether two readings of one thing say the same. Only plain data is looked into: what hides its value, such as a minted reference, is the same only as itself. */
export function sameReading(was: unknown, now: unknown): boolean {
  if (Object.is(was, now)) return true
  if (Array.isArray(was))
    return (
      Array.isArray(now) &&
      was.length === now.length &&
      was.every((item, at) => sameReading(item, now[at]))
    )
  if (!isPlain(was) || !isPlain(now)) return false
  const keys = Reflect.ownKeys(was)
  return (
    keys.length > 0 &&
    keys.every(key => typeof key === 'string') &&
    keys.length === Reflect.ownKeys(now).length &&
    keys.every(key => Object.hasOwn(now, key) && sameReading(was[key], now[key]))
  )
}
