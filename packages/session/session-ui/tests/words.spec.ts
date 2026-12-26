import { expect, it } from 'vitest'
import type { Plain } from '../src/model/plain.ts'
import { readWords } from '../src/model/kept-words.ts'
import {
  changeBetween,
  chipsBetween,
  cutOf,
  inFront,
  joined,
  mentionsIn,
  readAloud,
  wordsOf,
  type Pointed,
} from '../src/model/words.ts'

const CART: Pointed = {
  source: 'workspace',
  identity: 'cart',
  version: 'v1',
  shown: '@cart.ts',
  kind: 'file',
  icon: 'file',
  name: 'cart.ts',
  within: 'shop',
}
const DOCS: Pointed = { ...CART, identity: 'docs', shown: '@docs', kind: 'directory', name: 'docs' }
const SAID = joined(wordsOf('看 '), chipsBetween('', [CART, DOCS], ''), wordsOf('对吗'))
const standing = ({ chips }: typeof SAID) =>
  chips.map(({ from, to, pointed }) => [from, to, pointed.shown])

it('puts things pointed at between spaces, once where a space or an end is there already', () => {
  expect(chipsBetween('看', [CART], '对').text).toBe(' @cart.ts ')
  expect(chipsBetween('看 ', [CART], ' 对').text).toBe('@cart.ts')
  expect(chipsBetween('', [CART, DOCS], '').text).toBe('@cart.ts @docs ')
  expect([SAID.text, standing(SAID)]).toEqual([
    '看 @cart.ts @docs 对吗',
    [
      [2, 10, '@cart.ts'],
      [11, 16, '@docs'],
    ],
  ])
})

it('a cut takes along what is wholly in it, and leaves behind what it cuts through', () => {
  expect(standing(cutOf(SAID, 2, 11))).toEqual([[0, 8, '@cart.ts']])
  expect(standing(cutOf(SAID, 3, 16))).toEqual([[8, 13, '@docs']])
})

it('keeps both when words come back while others are written, a line apart', () => {
  const both = inFront(SAID, joined(wordsOf('  '), chipsBetween('', [DOCS], 'x')))
  expect([both.text, standing(both).at(-1)]).toEqual([
    '看 @cart.ts @docs 对吗\n\n@docs ',
    [21, 26, '@docs'],
  ])
  expect(inFront(SAID, wordsOf(' '))).toEqual(SAID)
  expect(inFront(wordsOf(''), SAID)).toEqual(SAID)
})

it('finds the one stretch in which two texts differ', () => {
  expect(changeBetween('/pl 做', '/plan 做')).toEqual({ from: 3, to: 3, insert: 'an' })
  expect(changeBetween('aa', 'a')).toEqual({ from: 1, to: 2, insert: '' })
  expect(changeBetween('一', '一')).toEqual({ from: 1, to: 1, insert: '' })
})

it('sends a pointer with where it stands and whether it has a draft, and nothing only a person reads', () => {
  const quoted = {
    ...CART,
    shown: '@cart.ts:9-12',
    lines: { from: 9, to: 12 },
    quote: { text: 'const', drafted: true },
  }
  expect(
    mentionsIn(chipsBetween('', [quoted, DOCS], ' '), identity => identity === 'cart'),
  ).toEqual([
    {
      source: 'workspace',
      identity: 'cart',
      version: 'v1',
      shown: '@cart.ts:9-12',
      lines: { from: 9, to: 12 },
      quote: { text: 'const', drafted: true },
      by: 'person',
      at: { from: 0, to: 13 },
      drafted: true,
    },
    {
      source: 'workspace',
      identity: 'docs',
      version: 'v1',
      shown: '@docs',
      by: 'person',
      at: { from: 14, to: 19 },
      drafted: false,
    },
  ])
})

it('is said by name, lines and workspace', () => {
  expect(readAloud({ ...CART, lines: { from: 9, to: 12 } })).toBe(
    '点名，cart.ts 第 9 到 12 行，工作区 shop',
  )
  expect(readAloud({ ...CART, lines: { from: 9, to: 9 }, within: null })).toBe(
    '点名，cart.ts 第 9 行',
  )
  expect(readAloud({ ...CART, name: '报价.pdf', place: '第 3 页' })).toBe(
    '点名，报价.pdf 第 3 页，工作区 shop',
  )
  expect(readAloud({ ...DOCS, kind: 'workspace', name: 'shop' })).toBe('点名，shop')
})

const written = (words: typeof SAID): Plain => JSON.parse(JSON.stringify(words.chips)) as Plain

it('reads back what was written down, and takes for plain words whatever does not stand where it says', () => {
  expect(readWords(SAID.text, written(SAID))).toEqual(SAID)
  expect(readWords(`x${SAID.text}`, written(SAID)).chips).toEqual([])
  const [first, second] = written(SAID) as readonly Plain[]
  expect(standing(readWords(SAID.text, [second!, first!]))).toEqual([[11, 16, '@docs']])
  expect(readWords(SAID.text, [{ from: 2, to: 10, pointed: { shown: '@cart.ts' } }]).chips).toEqual(
    [],
  )
  expect(readWords(SAID.text, 'nothing').chips).toEqual([])
})
