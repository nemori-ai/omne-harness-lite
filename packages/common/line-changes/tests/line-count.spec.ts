import { lineCount, linesOf } from '@omne-harness/line-changes'
import fc from 'fast-check'
import { expect, it } from 'vitest'

const counted = (...parts: string[]): number => {
  const count = lineCount()
  for (const part of parts) count.add(new TextEncoder().encode(part))
  return count.lines()
}

it('a last line without an end counts, and an end starts no line', () => {
  expect(['', 'a', 'a\n', 'a\nb', 'a\nb\n', '\n\n'].map(text => counted(text))).toEqual([
    0, 1, 1, 2, 2, 2,
  ])
})

it('is the same however the text is cut in parts', () => {
  const text = fc.array(fc.constantFrom('a', '\n', '\u4e00'), { maxLength: 30 })
  fc.assert(
    fc.property(fc.array(text), parts => {
      const all = parts.map(part => part.join(''))
      expect(counted(...all)).toBe(linesOf(all.join('')).length)
    }),
  )
})
