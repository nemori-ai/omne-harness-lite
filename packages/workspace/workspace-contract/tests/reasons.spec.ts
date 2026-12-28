import { expect, it } from 'vitest'
import { because, COPY_REASONS, inWords, reasonOf } from '../src/index.ts'

it('a reason is one of the words, with what it is about after it', () => {
  for (const word of COPY_REASONS) {
    expect(reasonOf(because(word))).toEqual({ word, about: '' })
    expect(reasonOf(because(word, 'a: b'))).toEqual({ word, about: 'a: b' })
  }
})

it('what is said in other words is marked as said, and stays so', () => {
  const told = 'fatal: not a git repository: /shop'
  expect(inWords(told)).toBe(`said: ${told}`)
  expect(inWords(inWords(told))).toBe(`said: ${told}`)
  expect(inWords('no-commit-yet')).toBe('no-commit-yet')
})
