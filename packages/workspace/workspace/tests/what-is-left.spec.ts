import { expect, it } from 'vitest'
import { isStillThere } from '../src/landing/what-is-left.ts'

const lines = (text: string) => text.split('|')
it.each<[string, string, string, string, boolean]>([
  ['a line it brought stands', 'a|b', 'a|new|b', 'a|new|b|person', true],
  ['the line was taken out by hand', 'a|b', 'a|new|b', 'a|b|person', false],
  ['a person wrote on in its line', 'price', 'ONE', 'ONE and person|more', true],
  ['only what the person wrote there is left', 'price', 'ONE', 'price and person|more', false],
  ['a line of it stands beside one that was taken out', 'a', 'a|one|two', 'a|two', true],
  ['what it removed is still gone', 'a|b|c', 'a|c', 'a|c|person', true],
  ['what it removed is there again', 'a|b|c', 'a|c', 'a|b|c', false],
  ['the same in Chinese, where a person wrote on', '价格', '价格含税', '价格含税与运费', true],
  ['the same in Chinese, taken out by hand', '价格', '合计', '价格与运费', false],
  ['only an empty line of it stands', 'a|b', 'a||new|b', 'a||b', false],
])('%s', (_name, before, after, now, is) => {
  expect(isStillThere(lines(before), lines(after), lines(now))).toBe(is)
})
