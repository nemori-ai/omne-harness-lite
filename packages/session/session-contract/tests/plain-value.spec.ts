import { expect, it } from 'vitest'
import { fromJsonValue, toJsonValue } from '../src/entries.ts'

it.each(['{"__proto__":{"a":1},"b":2}', '{"__proto__":1,"b":{"__proto__":null}}'])(
  'reads a value tree with a member named __proto__ back as it was: %s',
  text => {
    const tree = toJsonValue(JSON.parse(text))
    expect(JSON.stringify(fromJsonValue(tree))).toBe(text)
  },
)
