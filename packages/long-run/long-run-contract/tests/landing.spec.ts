import { expect, it } from 'vitest'
import { landingOf } from '../src/index.ts'

it.each([
  ['R1', ['R1'], null],
  ['R1 R12', ['R1', 'R12'], null],
  ['R1; also sent; to Zhang', ['R1'], 'also sent; to Zhang'],
  ['answered in words', [], 'answered in words'],
  ['R1 and more', [], 'R1 and more'],
  ['see R1', [], 'see R1'],
  ['', [], null],
])('what a word became, read back: %j', (became, asks, note) => {
  expect(landingOf(became)).toEqual({ asks, note })
})
