import { hash } from 'node:crypto'
import { canonicalRecordText, isLasting } from '@omne-harness/canonical-json/record'

const STRICT_SCALARS = { strictScalars: true } as const

export function canonicalJson(value: unknown): string {
  return canonicalRecordText(value, STRICT_SCALARS)
}

/** The digest of a value that can never change, for as long as the value lives. */
const digests = new WeakMap<object, string>()

const digestOf = (value: unknown): string => `sha256:${hash('sha256', canonicalJson(value), 'hex')}`

export function canonicalDigest(value: unknown): string {
  if (!isLasting(value)) return digestOf(value)
  const known = digests.get(value)
  if (known !== undefined) return known
  const digest = digestOf(value)
  digests.set(value, digest)
  return digest
}
