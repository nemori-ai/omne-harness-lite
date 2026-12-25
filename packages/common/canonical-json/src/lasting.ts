const lasting = new WeakSet<object>()

function plain(value: object): boolean {
  const prototype: unknown = Object.getPrototypeOf(value)
  if (Array.isArray(value)) return prototype === Array.prototype
  return prototype === Object.prototype || prototype === null
}

function lastingScalar(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value) && !Object.is(value, -0)
  return value === null || typeof value === 'string' || typeof value === 'boolean'
}

function lastingMember(value: object, key: string | symbol): boolean {
  if (typeof key !== 'string') return false
  if (key === 'length' && Array.isArray(value)) return true
  const held = Object.getOwnPropertyDescriptor(value, key)
  if (held === undefined || !('value' in held) || held.enumerable !== true) return false
  return lastingScalar(held.value) || isLasting(held.value)
}

/** Whether the value can never read otherwise than now: plain JSON data, frozen through, with no accessor. */
export function isLasting(value: unknown): value is object {
  if (typeof value !== 'object' || value === null) return false
  if (lasting.has(value)) return true
  if (!Object.isFrozen(value) || !plain(value)) return false
  if (!Reflect.ownKeys(value).every(key => lastingMember(value, key))) return false
  lasting.add(value)
  return true
}

function freezeThrough(value: unknown): void {
  if (typeof value !== 'object' || value === null || Object.isFrozen(value)) return
  Object.freeze(value)
  for (const member of Object.values(value)) freezeThrough(member)
}

/** The value itself when it can never change; else a copy of its own, frozen through. */
export function lastingCopy<T>(value: T): T {
  if (typeof value !== 'object' || value === null || isLasting(value)) return value
  const copy = structuredClone(value)
  freezeThrough(copy)
  return copy
}
