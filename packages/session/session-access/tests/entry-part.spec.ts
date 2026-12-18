import { describe, expect, it } from 'vitest'
import { entryPart, MIN_PART_BYTES } from '../src/entry-part.ts'

const ALPHABET = [
  'a',
  ' ',
  '"',
  '\\',
  '\n',
  '\t',
  '\u0001',
  '\u001f',
  'é',
  '中',
  '😀',
  ' ',
  '\ud800',
  '\udc00',
]

function texts(count: number): string[] {
  let seed = 7
  const next = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % n
  }
  return Array.from({ length: count }, () =>
    Array.from({ length: next(300) }, () => ALPHABET[next(ALPHABET.length)]).join(''),
  )
}

function partsOf(text: string, partBytes: number): string[] {
  const parts: string[] = []
  let offset: number | null = 0
  while (offset !== null) {
    const read = entryPart(text, offset, partBytes)
    if (read === null) throw new Error(`refused offset ${offset}`)
    parts.push(read.part)
    offset = read.next
  }
  return parts
}

describe('an entry text cut into parts', () => {
  it('joins back to the text, each part fitting the bound once written as a JSON string', () => {
    for (const [at, text] of texts(500).entries()) {
      const partBytes = MIN_PART_BYTES + (at % 48)
      const parts = partsOf(text, partBytes)
      expect(parts.join('')).toBe(text)
      for (const part of parts)
        expect(Buffer.byteLength(JSON.stringify(part)) - 2).toBeLessThanOrEqual(partBytes)
    }
  })

  it('never ends a part between the two halves of a pair', () => {
    const text = '😀'.repeat(40)
    for (const part of partsOf(text, MIN_PART_BYTES + 1)) expect(part.length % 2).toBe(0)
  })

  it('refuses an offset past the end, inside a pair, and a bound too small to move', () => {
    expect(entryPart('abc', 4, 64)).toBeNull()
    expect(entryPart('a😀', 2, 64)).toBeNull()
    expect(entryPart('abc', 0, MIN_PART_BYTES - 1)).toBeNull()
    expect(entryPart('abc', 3, 64)).toEqual({ part: '', next: null })
  })
})
