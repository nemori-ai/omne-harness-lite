import fc from 'fast-check'
import { expect, it } from 'vitest'
import {
  canonicalInitializationValue,
  sameInitializationValue,
} from '../src/initialization-plan.ts'
import { toJsonValue } from '../src/entries.ts'
import { canonicalText } from '../src/operations.ts'

const written = (value: unknown): string => canonicalText(canonicalInitializationValue(value))
const turned = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(turned)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(
    Object.entries(value)
      .reverse()
      .map(([key, held]) => [key, turned(held)]),
  )
}

it('calls two values the same exactly where their canonical texts are', () => {
  const small = fc.jsonValue({ maxDepth: 3, stringUnit: fc.constantFrom('a', 'b') })
  fc.assert(
    fc.property(small, small, (left, right) => {
      expect(sameInitializationValue(left, right)).toBe(written(left) === written(right))
      expect(sameInitializationValue(left, structuredClone(left))).toBe(true)
    }),
    { numRuns: 1000 },
  )
})

it('looks past the order of members, of an object and of a tree alike', () => {
  fc.assert(
    fc.property(fc.jsonValue({ maxDepth: 3 }), value => {
      expect(sameInitializationValue(value, turned(value))).toBe(true)
      expect(sameInitializationValue(toJsonValue(value), toJsonValue(turned(value)))).toBe(true)
    }),
  )
})

it.each([
  [{ a: 1 }, { b: 1 }],
  [{ a: 1 }, { a: 1, b: 1 }],
  [
    [1, 2],
    [2, 1],
  ],
  [[1], { 0: 1 }],
  [[], {}],
  [null, {}],
  ['1', 1],
  [
    { kind: 'number', lexeme: '1.0' },
    { kind: 'number', lexeme: '1' },
  ],
])('tells %j from %j', (left, right) => {
  expect(sameInitializationValue(left, right)).toBe(false)
  expect(sameInitializationValue(right, left)).toBe(false)
})
