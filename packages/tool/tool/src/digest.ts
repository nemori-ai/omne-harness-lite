import { createHash } from 'node:crypto'
import { canonicalRecordText } from '@omne-harness/canonical-json/record'

const STRICT_SCALARS = { strictScalars: true } as const

export function canonicalJson(value: unknown): string {
  return canonicalRecordText(value, STRICT_SCALARS)
}

export function canonicalDigest(value: unknown): string {
  return `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`
}
