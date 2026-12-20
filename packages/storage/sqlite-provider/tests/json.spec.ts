import { describe, expect, it } from 'vitest'
import type { JsonValue } from '@omne-harness/sql-contract'
import { canonicalJson, isStrictJson, writeJson } from '../src/json.ts'

const rejects = (value: unknown): void => {
  expect(isStrictJson(value)).toBe(false)
  expect(() => canonicalJson(value)).toThrow(new TypeError('value is not strict JSON'))
}

describe('canonicalJson', () => {
  it('writes the same canonical text as the write path', () => {
    const value = {
      z: [1, -0, 1.5, 1e21, 'x\u0000\u{1F600}'],
      a: { b: true, a: null },
      b: [],
    }
    expect(canonicalJson(value)).toBe(
      '{"a":{"a":null,"b":true},"b":[],"z":[1,0,1.5,1e+21,"x\\u0000\u{1F600}"]}',
    )
    expect(canonicalJson(value)).toBe(writeJson(value as JsonValue))
    expect(canonicalJson(Object.create(null))).toBe('{}')
  })

  it('accepts shared references that are not cyclic', () => {
    const shared = { a: 1 }
    expect(canonicalJson({ x: shared, y: [shared] })).toBe('{"x":{"a":1},"y":[{"a":1}]}')
  })

  const sparseArray: unknown[] = [1]
  sparseArray.length = 3
  sparseArray[2] = 3
  it.each([
    ['undefined', undefined],
    ['function', () => 1],
    ['symbol', Symbol('x')],
    ['bigint', 1n],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['negative Infinity', Number.NEGATIVE_INFINITY],
    ['lone surrogate in string', '\uD800'],
    ['lone surrogate in key', { ['\uDC00']: 1 }],
    ['Date', new Date(0)],
    ['Map', new Map()],
    ['class instance', new (class {})()],
    ['non-enumerable property', Object.defineProperty({}, 'a', { value: 1, enumerable: false })],
    ['symbol key', { [Symbol('x')]: 1 }],
    ['getter', Object.defineProperty({}, 'a', { get: () => 1, enumerable: true })],
    ['sparse array', sparseArray],
    ['array with extra property', Object.assign([1], { a: 1 })],
    ['nested invalid', { a: [{ b: Number.NaN }] }],
    ['invalid in array', [undefined]],
  ])('rejects %s', (_name, value) => rejects(value))

  it('rejects a circular object and a circular array', () => {
    const object: Record<string, unknown> = {}
    object['self'] = object
    rejects(object)
    const array: unknown[] = []
    array.push(array)
    rejects(array)
  })

  it('turns a stack overflow on very deep nesting into a TypeError', () => {
    let value: unknown = 1
    for (let depth = 0; depth < 100_000; depth += 1) value = [value]
    expect(() => canonicalJson(value)).toThrow(TypeError)
    expect(isStrictJson(value)).toBe(false)
  })
})
