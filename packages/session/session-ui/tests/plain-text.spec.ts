import { expect, it } from 'vitest'
import { plainOfTree, plainText, toPlain, type JsonTree, type Plain } from '../src/model/plain.ts'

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

it('reads a member named __proto__ out of a value tree, held as a tree or as plain data', () => {
  const tree: JsonTree = {
    kind: 'object',
    entries: [
      { key: '__proto__', value: { kind: 'string', value: 'x' } },
      { key: 'b', value: { kind: 'null' } },
    ],
  }
  const text = '{"__proto__":"x","b":null}'
  expect(JSON.stringify(toPlain(tree))).toBe(text)
  expect(JSON.stringify(plainOfTree(tree as unknown as Plain))).toBe(text)
})
