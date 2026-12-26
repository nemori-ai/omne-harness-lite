import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import {
  canonicalRecordText,
  isLasting,
  keepText,
  keysInOrder,
  lastingCopy,
  objectText,
  oncePerLasting,
} from '@omne-harness/canonical-json/record'
import { keepText as marked, textOnce } from '../src/kept-text.ts'

function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const member of Object.values(value)) frozen(member)
    Object.freeze(value)
  }
  return value
}
const strict = (value: unknown) => canonicalRecordText(value, { strictScalars: true })
const tree = fc.jsonValue({ noUnicodeString: false, maxDepth: 4 }).map(value => ({ value }))

describe('a lasting value', () => {
  it('is plain JSON data frozen through', () => {
    expect(isLasting(frozen({ a: [1, 'x', null, true, { b: [] }] }))).toBe(true)
    expect(isLasting(frozen(Object.assign(Object.create(null) as object, { a: 1 })))).toBe(true)
  })

  it.each<readonly [string, unknown]>([
    ['a scalar', 'text'],
    ['null', null],
    ['one that is not frozen', { a: 1 }],
    ['one with a part that is not frozen', Object.freeze({ a: Object.freeze([{ b: 1 }]) })],
    [
      'one with an accessor',
      Object.freeze(Object.defineProperty({}, 'a', { get: () => 1, enumerable: true })),
    ],
    ['one with a hidden member', Object.freeze(Object.defineProperty({}, 'a', { value: 1 }))],
    ['one with a symbol key', frozen({ [Symbol('a')]: 1 })],
    ['one with a member JSON leaves out', frozen({ a: undefined })],
    ['one with a function', frozen({ toJSON: () => 1 })],
    ['one with a number JSON lacks', frozen([Number.NaN])],
    ['one with a negative zero, which JSON reads back as zero', frozen([-0])],
    ['an array of another class', Object.freeze(new (class extends Array<number> {})())],
    ['an instance of a class', Object.freeze(new Date(0))],
  ])('is not %s', (_name, value) => {
    expect(isLasting(value)).toBe(false)
  })

  it('is told anew when it was not frozen yet at the first question', () => {
    const value = { a: { b: 1 } }
    expect(isLasting(value)).toBe(false)
    expect(isLasting(frozen(value))).toBe(true)
  })
})

describe('a kept text', () => {
  it('is the text the value has when nothing is kept, alone and inside another value', () => {
    fc.assert(
      fc.property(tree, value => {
        const kept = frozen(structuredClone(value))
        keepText(kept)
        for (let round = 0; round < 2; round += 1) {
          expect(strict(kept)).toBe(strict(value))
          expect(strict({ z: kept, a: [kept] })).toBe(strict({ z: value, a: [value] }))
          expect(canonicalRecordText({ kept })).toBe(canonicalRecordText({ kept: value }))
        }
      }),
    )
  })

  it('is written once when it was asked to be kept, and each time when it was not', () => {
    const writes = (value: object) => {
      let count = 0
      const write = () => `text ${String((count += 1))}`
      const told = [textOnce(value, write), textOnce(value, write)]
      return { count, told }
    }
    const kept = frozen({ a: 1 })
    marked(kept)
    expect(writes(kept)).toEqual({ count: 1, told: ['text 1', 'text 1'] })
    marked(kept)
    expect(writes(kept)).toEqual({ count: 0, told: ['text 1', 'text 1'] })
    expect(writes(frozen({ a: 1 })).count).toBe(2)
    const open = { a: 1 }
    marked(open)
    expect(writes(open).count).toBe(2)
  })

  it('is refused, however deep, where strict scalars are asked for and JSON has no text', () => {
    for (const value of [[[Number.NaN]], { a: [() => 1] }, { a: { b: Symbol('b') } }])
      expect(() => strict(value)).toThrow('has no canonical JSON')
  })

  it('is never kept of a value that can still change', () => {
    const value = { a: Object.freeze({ b: 1 }), c: { d: 1 } }
    keepText(value)
    expect(strict(value)).toBe('{"a":{"b":1},"c":{"d":1}}')
    value.c.d = 2
    expect(strict(value)).toBe('{"a":{"b":1},"c":{"d":2}}')
  })
})

describe('a lasting copy', () => {
  it('is the value itself when it can never change, and a frozen copy of its own when it can', () => {
    const lasting = frozen({ a: [1] })
    expect(lastingCopy(lasting)).toBe(lasting)
    expect([lastingCopy('text'), lastingCopy(null)]).toEqual(['text', null])
    const open = { a: Object.freeze([{ b: 1 }]) }
    const copy = lastingCopy(open)
    open.a[0]!.b = 2
    expect(copy).toEqual({ a: [{ b: 1 }] })
    expect(isLasting(copy)).toBe(true)
  })
})

describe('what is worked out once', () => {
  const counted = () => {
    let count = 0
    const of = oncePerLasting(value => `${String((count += 1))}:${strict(value)}`)
    return { of, count: () => count }
  }

  it('is worked out once of a value that can never change, and apart for each function', () => {
    const [one, other] = [counted(), counted()]
    const value = frozen({ a: [1] })
    expect([one.of(value), one.of(value), other.of(value)]).toEqual(Array(3).fill('1:{"a":[1]}'))
    expect(one.of(frozen({ a: [1] }))).toBe('2:{"a":[1]}')
  })

  it('is worked out each time of one that can, however little of it is open', () => {
    const { of } = counted()
    const value = Object.freeze({ a: { b: 1 } })
    expect(of(value)).toBe('1:{"a":{"b":1}}')
    value.a.b = 2
    expect(of(value)).toBe('2:{"a":{"b":2}}')
    expect([of('x'), of('x'), of(null)]).toEqual(['3:"x"', '4:"x"', '5:null'])
  })

  it('is kept from when the value was frozen through, not from before', () => {
    const { of, count } = counted()
    const value = { a: { b: 1 } }
    of(value)
    frozen(value)
    expect([of(value), of(value)]).toEqual(Array(2).fill('2:{"a":{"b":1}}'))
    expect(count()).toBe(2)
  })

  it('leaves a refusal to the function, and asks it again', () => {
    const { of, count } = counted()
    const value = frozen([Number.NaN])
    for (let round = 0; round < 2; round += 1) expect(() => of(value)).toThrow('no canonical JSON')
    expect(count()).toBe(2)
  })
})

describe('the keys in order', () => {
  const byUnits = (value: object) => Object.keys(value).toSorted()

  it('are those sort gives, few or many, whatever order they were put in', () => {
    const key = fc.oneof(fc.string({ unit: 'binary', maxLength: 4 }), fc.nat(40).map(String))
    fc.assert(
      fc.property(fc.uniqueArray(key, { maxLength: 60 }), keys => {
        const value = Object.fromEntries(keys.map(each => [`${each}`, 1]))
        expect(keysInOrder(value)).toEqual(byUnits(value))
      }),
    )
  })

  it('are a list of their own: the value keeps the order it had', () => {
    const value = { b: 1, a: 2 }
    keysInOrder(value)
    expect(Object.keys(value)).toEqual(['b', 'a'])
  })
})

describe('the text of an object', () => {
  it('reads each member once, in the order of the keys, and leaves out what has no text', () => {
    const read: string[] = []
    const value = new Proxy(
      { b: 1, c: null, a: 'x' },
      { get: (of, key) => (read.push(String(key)), Reflect.get(of, key)) },
    )
    expect(
      objectText(value, member => (member === null ? undefined : JSON.stringify(member))),
    ).toBe('{"a":"x","b":1}')
    expect(read).toEqual(['a', 'b', 'c'])
    expect(objectText({ a: 1 }, () => undefined)).toBe('{}')
  })
})
