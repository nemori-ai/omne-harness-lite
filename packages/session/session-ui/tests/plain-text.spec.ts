import { expect, it } from 'vitest'
import { plainText } from '../src/model/plain.ts'

it('writes a value on its own as itself, and an empty list or record as its brackets', () => {
  expect(plainText(3)).toBe('3')
  expect(plainText(null)).toBe('null')
  expect(plainText(false)).toBe('false')
  expect(plainText([])).toBe('[]')
  expect(plainText({ asked: [], told: {} })).toBe('asked:\n  []\ntold:\n  {}')
})

it('ends the line of a key whose text is empty at the key, with nothing after it', () => {
  expect(plainText({ note: '', ok: true })).toBe('note:\nok: true')
})
