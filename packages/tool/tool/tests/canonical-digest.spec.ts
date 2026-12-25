import { createHash } from 'node:crypto'
import fc from 'fast-check'
import { expect, it } from 'vitest'
import { canonicalDigest, canonicalJson } from '@omne-harness/tool'

function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) frozen(member)
    Object.freeze(value)
  }
  return value
}
const written = (value: unknown) =>
  `sha256:${createHash('sha256').update(canonicalJson(value)).digest('hex')}`

it('is the SHA-256 of the canonical text, asked once or again, of a value that may change or not', () => {
  fc.assert(
    fc.property(fc.jsonValue({ noUnicodeString: false, maxDepth: 4 }), value => {
      const lasting = frozen(structuredClone(value))
      for (const each of [value, lasting, lasting])
        expect(canonicalDigest(each)).toBe(written(value))
    }),
  )
})

it('follows a value that changes, frozen on the outside or not', () => {
  const part = { b: 1 }
  const value = Object.freeze({ part })
  const before = canonicalDigest(value)
  part.b = 2
  expect(canonicalDigest(value)).not.toBe(before)
  expect(canonicalDigest(value)).toBe(written({ part: { b: 2 } }))
})
