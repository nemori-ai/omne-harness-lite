import { expect, it } from 'vitest'
import { writingsLeftOut } from '../src/languages.ts'

it.each([
  ['a Japanese title holds Han characters and is Japanese', ['触発線の変更'], 'x', ['Japanese']],
  ['a title with a Latin name in it is in the other writing', ['重建 kernel'], 'x', ['Chinese']],
  [
    'Korean, Cyrillic and Arabic are told apart',
    ['한국어', 'ядро', 'نواة'],
    'x',
    ['Korean', 'Cyrillic', 'Arabic'],
  ],
  ['one asked for in is not left out', ['重建', 'kernel'], 'kernel', ['Chinese']],
  [
    'Han characters asked for count for Chinese, not for Japanese',
    ['カーネル', '重建'],
    '触发',
    ['Japanese'],
  ],
  ['the most used comes first', ['a', '重建', '触发'], 'ядро', ['Chinese', 'Latin']],
  ['a session without a title, or one of digits, tells nothing', [null, '2026-12-30'], 'x', []],
])('%s', (_label, titles, asked, left) => {
  expect(writingsLeftOut(titles, asked)).toEqual(left)
})
