import { expect, it } from 'vitest'
import { snippetText } from '../src/index.ts'

it('is all a snippet shows, each of its pieces in their order', () => {
  expect(snippetText({ before: 'the ', match: 'kernel', after: ' a' })).toBe('the kernel a')
  const rest = [
    { match: 'c', after: ' d ' },
    { match: 'e', after: '' },
  ]
  expect(snippetText({ before: '', match: '', after: 'b ', rest })).toBe('b c d e')
})
