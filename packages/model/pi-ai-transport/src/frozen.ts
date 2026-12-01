const through = new WeakSet<object>()

export function freezeThrough<T extends object>(value: T): T {
  const seen = new Set<object>()
  const pending: object[] = [value]
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    if (through.has(next) || seen.has(next)) continue
    seen.add(next)
    Object.freeze(next)
    for (const child of Object.values(next))
      if (typeof child === 'object' && child !== null) pending.push(child)
  }
  for (const each of seen) through.add(each)
  return value
}

export const isFrozenThrough = (value: object): boolean => through.has(value)
