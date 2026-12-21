import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { canonicalText } from '../src/operations.ts'

function reference(value: unknown): string {
  return JSON.stringify(value, (_key, member: unknown) => {
    if (typeof member !== 'object' || member === null || Array.isArray(member)) return member
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(member).sort())
      sorted[key] = (member as Readonly<Record<string, unknown>>)[key]
    return sorted
  }) as string
}

const json: fc.Arbitrary<unknown> = fc.letrec(tie => ({
  node: fc.oneof(
    { weight: 1, arbitrary: fc.constant(null) },
    { weight: 1, arbitrary: fc.boolean() },
    { weight: 1, arbitrary: fc.double({ noNaN: true, noDefaultInfinity: true }) },
    { weight: 2, arbitrary: fc.string({ maxLength: 8 }) },
    { weight: 2, arbitrary: fc.array(tie('node'), { maxLength: 4 }) },
    {
      weight: 2,
      arbitrary: fc.dictionary(fc.string({ maxLength: 4 }), tie('node'), { maxKeys: 4 }),
    },
  ),
})).node

describe('canonicalText', () => {
  it('matches sorted-key JSON.stringify over generated JSON values', () => {
    fc.assert(
      fc.property(json, value => {
        expect(canonicalText(value)).toBe(reference(value))
      }),
      { numRuns: 300 },
    )
  })

  it('matches JSON.stringify over values JSON drops or normalizes', () => {
    const values: unknown[] = [
      { b: 1, a: undefined, c: [undefined, 2, { z: undefined, y: 1 }] },
      { a: -0, b: Number.NaN, c: Number.POSITIVE_INFINITY },
      { '10': 'ten', '2': 'two', a: 'a' },
      { text: 'line\n\t"quoted"\\\u0000😀' },
    ]
    for (const value of values) expect(canonicalText(value)).toBe(reference(value))
  })

  it('throws on circular values', () => {
    const circular: Record<string, unknown> = {}
    circular['self'] = circular
    expect(() => canonicalText(circular)).toThrow(TypeError)
  })
})
