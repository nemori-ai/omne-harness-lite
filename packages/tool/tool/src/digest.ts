import { hash } from 'node:crypto'
import { canonicalRecordText, oncePerLasting } from '@omne-harness/canonical-json/record'

const STRICT_SCALARS = { strictScalars: true } as const

export function canonicalJson(value: unknown): string {
  return canonicalRecordText(value, STRICT_SCALARS)
}

export const canonicalDigest = oncePerLasting(
  value => `sha256:${hash('sha256', canonicalJson(value), 'hex')}`,
)
