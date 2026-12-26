import { expect, it } from 'vitest'
import { fragmentAt, placesAfter } from '../src/model/mention-fragment.ts'
import { chipsBetween, joined, wordsOf, type Pointed } from '../src/model/words.ts'

const found = (text: string) => fragmentAt(wordsOf(text), text.length)?.words ?? null
const CART = { shown: '@cart.ts' } as Pointed

it.each([
  ['@', ''],
  ['@cou', 'cou'],
  ['看 @cou', 'cou'],
  ['看@cou', 'cou'],
  ['（@cou', 'cou'],
  ['看,@cou', 'cou'],
  ['＠折扣', '折扣'],
  ['第一行\n@cou cart', 'cou cart'],
  ['```\n代码\n```\n@cou', 'cou'],
  ['`代码` @cou', 'cou'],
  ['~~~\n代码\n~~~\n@cou', 'cou'],
  ['一段话\n    @cou', 'cou'],
  ['- 一项\n\n    @cou', 'cou'],
  ['有一个 ` 没合上\n@cou', 'cou'],
])('%j looks for what comes after its @', (text, words) => expect(found(text)).toBe(words))

it.each([
  'user@example.com',
  'a.@x',
  'a_@x',
  '9@x',
  '没有',
  '@上一行\n下一行',
  '`@omne',
  '```\n@omne',
  '~~~\n@omne',
  '~~~\n```\n@omne',
  '````\n```\n@omne',
  '一段话\n\n    @omne',
  '\t@omne',
  '    代码\n    @omne',
  '- 一项\n\n        @omne',
  'npm i `x` `@omne',
])('%j is plain words', text => expect(found(text)).toBeNull())

it('starts behind what is pointed at already, never in it', () => {
  const words = joined(chipsBetween('', [CART], ' '), wordsOf('@ab'))
  expect(fragmentAt(words, 8)).toBeNull()
  expect(fragmentAt(words, 4)).toBeNull()
  expect(fragmentAt(words, words.text.length)).toEqual({ from: 8, to: 11, words: 'ab' })
})

it('follows a place through what changes before it, and loses one that is changed', () => {
  expect(placesAfter([0, 5], '@ab  @cd', 'x@ab  @cd')).toEqual([1, 6])
  expect(placesAfter([5], '@ab  @cd', '@ab')).toEqual([])
  expect(placesAfter([0], '@ab', '@abc')).toEqual([0])
})
