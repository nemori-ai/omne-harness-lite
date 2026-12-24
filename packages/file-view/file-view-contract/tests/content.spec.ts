import { expect, it } from 'vitest'
import { bytesOf, contentOf } from '../src/index.ts'

it.each([
  ['with a byte order mark', '\uFEFFa\n'],
  ['with ends of lines of two kinds', 'a\r\nb\n'],
  ['empty', ''],
])('a text %s comes back to the last byte', (_what, text) => {
  const bytes = new TextEncoder().encode(text)
  expect(contentOf(bytes)).toBe(text)
  expect(bytesOf(contentOf(bytes))).toEqual(bytes)
})

it('what is not UTF-8 stays the bytes it is', () => {
  const bytes = Uint8Array.of(0x61, 0xff)
  expect(contentOf(bytes)).toBe(bytes)
  expect(bytesOf(bytes)).toBe(bytes)
})
