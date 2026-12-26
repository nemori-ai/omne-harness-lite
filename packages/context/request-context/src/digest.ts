import { createHash } from 'node:crypto'
import { oncePerLasting } from '@omne-harness/canonical-json/record'

export function canonical(value: unknown): string {
  if (value === undefined) return 'null'
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  return `{${Object.entries(value)
    .filter(([, item]) => item !== undefined)
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
    .join(',')}}`
}
export function adoptionDigest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex')
}
export const digest = oncePerLasting(value =>
  createHash('sha256').update(canonical(value)).digest('base64url'),
)
