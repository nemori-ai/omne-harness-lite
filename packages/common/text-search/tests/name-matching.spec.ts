import { foldName, nameMatching, nameTerms } from '@omne-harness/text-search'
import { expect, it } from 'vitest'

it.each([
  ['cart', '', 'cart.ts', 'name-start'],
  ['CART', '', 'My-Cart.ts', 'name'],
  ['cart', 'src/cart', 'index.ts', 'path'],
  ['src index', 'src/cart', 'index.ts', 'path'],
  ['cart ts', '', 'cart.ts', 'name-start'],
  ['ts cart', '', 'cart.ts', 'name'],
  ['src/ca', 'src', 'cart.ts', 'path'],
  ['src/ca', 'lib/src', 'cart.ts', 'path'],
  ['src/ca', 'src/deep', 'cart.ts', null],
  ['src/ca', 'src', 'my-cart.ts', null],
  ['/ca', '', 'cart.ts', 'path'],
  ['caf\u00e9', '', 'cafe\u0301.md', 'name-start'],
  ['cart coupon', 'src', 'cart.ts', null],
  ['', 'src', 'cart.ts', 'name-start'],
] as const)('%j of %j and %j is matched as %j', (words, directory, name, expected) => {
  const matching = nameMatching(nameTerms(words), foldName(directory))
  expect(matching(foldName(name))).toBe(expected)
})
