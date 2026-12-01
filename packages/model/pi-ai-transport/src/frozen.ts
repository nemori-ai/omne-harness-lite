const through = new WeakSet<object>()

/** Freezes plain data all the way down and marks it, so what is derived from it may be kept by identity. */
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
  through.add(value)
  return value
}

export const isFrozenThrough = (value: object): boolean => through.has(value)
