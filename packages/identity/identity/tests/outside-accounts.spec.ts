import { expect, it } from 'vitest'
import { bindingCodeIn, codeBinds, mintBindingCode } from '@omne-harness/identity'

const CODE = { tenant: 'ada', platform: 'slack:T1', late: false }

it('binds on one cell alone: an open code, of this platform, from an account of nobody else, that is not resting', () => {
  const cells = [undefined, CODE, { ...CODE, late: true }, { ...CODE, platform: 'slack:T2' }]
    .flatMap(code => [undefined, 'ada', 'bob'].map(holder => ({ code, holder })))
    .flatMap(cell => [false, true].map(resting => ({ ...cell, resting, platform: 'slack:T1' })))
  expect(cells.filter(codeBinds)).toEqual([
    { code: CODE, holder: undefined, resting: false, platform: 'slack:T1' },
    { code: CODE, holder: 'ada', resting: false, platform: 'slack:T1' },
  ])
})

it('mints codes of eight letters and digits nobody mistakes for one another, each read back as itself', () => {
  const codes = Array.from({ length: 400 }, mintBindingCode)
  for (const code of codes) {
    expect(code).toMatch(/^[ACDEFGHJKMNPQRTUVWXY34679]{8}$/u)
    expect(bindingCodeIn(code)).toBe(code)
  }
  expect(new Set(codes).size).toBe(codes.length)
})

it.each([
  ['acde3467', 'ACDE3467'],
  ['  ACDE-3467\n', 'ACDE3467'],
  ['ACDE 3467', 'ACDE3467'],
])('reads %j as a code a person typed', (text, code) => {
  expect(bindingCodeIn(text)).toBe(code)
})

it.each([
  ['a word of eight letters', 'THANKYEW'],
  ['a number of eight digits', '34679346'],
  ['a code with more said around it', 'code ACDE3467'],
  ['one letter too many', 'ACDE34679'],
  ['letters no code has', 'ACDE346O'],
  ['nothing', ''],
])('takes %s for no code', (_name, text) => {
  expect(bindingCodeIn(text)).toBeUndefined()
})
