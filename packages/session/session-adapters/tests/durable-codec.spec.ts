import { expect, it } from 'vitest'
import { decodeState, encodeState } from '../src/cordis/durable-codec.ts'

it.each(['{"__proto__":{"a":1},"b":2}', '{"__proto__":1,"b":{"__proto__":null}}'])(
  'keeps a member named __proto__ both ways: %s',
  text => {
    const encoded = encodeState(JSON.parse(text))
    expect(JSON.stringify(encoded)).toBe(text)
    expect(JSON.stringify(decodeState(encoded))).toBe(text)
  },
)

it('keeps a member that is undefined, and refuses a name kept for the marks', () => {
  const back = decodeState(encodeState({ a: undefined, b: 1 })) as object
  expect(Object.entries(back)).toEqual([
    ['a', undefined],
    ['b', 1],
  ])
  expect(() => encodeState({ $map: [] })).toThrow('reserved')
})
