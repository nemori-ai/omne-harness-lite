import { expect, it } from 'vitest'
import { bytesAreText, bytesOf, contentOf } from '../src/index.ts'

it.each([
  ['with a byte order mark', '\uFEFFa\n'],
  ['with ends of lines of two kinds', 'a\r\nb\n'],
  ['empty', ''],
])('a text %s comes back to the last byte', (_what, text) => {
  const bytes = new TextEncoder().encode(text)
  expect(contentOf(bytes)).toBe(text)
  expect(bytesOf(contentOf(bytes))).toEqual(bytes)
})

it.each([
  ['empty', [], false, true],
  ['UTF-8', [0xe5, 0x9b, 0xbe], false, true],
  ['UTF-8 cut in the middle of a character', [0x61, 0xe5, 0x9b], true, true],
  ['ending in half a character', [0x61, 0xe5, 0x9b], false, false],
  ['with a NUL in it', [0x61, 0, 0x62], false, false],
  ['not UTF-8', [0x61, 0xff, 0x62], true, false],
])('bytes that are %s', (_what, bytes, isCut, isText) => {
  expect(bytesAreText(Uint8Array.from(bytes), isCut)).toBe(isText)
})

it('what is not UTF-8 stays the bytes it is', () => {
  const bytes = Uint8Array.of(0x61, 0xff)
  expect(contentOf(bytes)).toBe(bytes)
  expect(bytesOf(bytes)).toBe(bytes)
})
