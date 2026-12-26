import type { CanonicalValue } from './index.ts'
import { keysInOrder } from './keys-in-order.ts'

export function writeCanonicalTs(value: CanonicalValue): string {
  if (value === null) return 'null'
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  if (typeof value === 'number') return String(value)
  if (typeof value === 'string') return JSON.stringify(value)
  if (Array.isArray(value)) {
    let out = '['
    for (let index = 0; index < value.length; index += 1) {
      if (index > 0) out += ','
      out += writeCanonicalTs(value[index] as CanonicalValue)
    }
    return `${out}]`
  }
  const object = value as { readonly [key: string]: CanonicalValue }
  const keys = keysInOrder(object)
  let out = '{'
  for (let index = 0; index < keys.length; index += 1) {
    if (index > 0) out += ','
    const key = keys[index]!
    out += `${JSON.stringify(key)}:${writeCanonicalTs(object[key] as CanonicalValue)}`
  }
  return `${out}}`
}
