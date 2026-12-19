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
  '\udbff',
  '\udfff',
  '\ud800\udc00',
  '\udbff\udfff',
  '\b',
  '\f',
  '\r',
  '\u001f',
  '\u0020',
  '\u007f',
  '\u0080',
  '\u07ff',
  '\u0800',
  '\uffff',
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
      let offset = 0
      for (const part of parts.slice(0, -1)) {
        offset += part.length
        const point = String.fromCodePoint(text.codePointAt(offset) ?? 0)
        const unit =
          point.length === 2 && text.slice(offset, offset + 2) === point ? point : text[offset]
        expect(Buffer.byteLength(JSON.stringify(part + unit)) - 2).toBeGreaterThan(partBytes)
      }
    }
  })

  it('fills each part to the bound for a text of any one kind of character', () => {
    const kinds = [
      'a',
      '"',
      '\\',
      '\b',
      '\t',
      '\n',
      '\f',
      '\r',
      '\u0001',
      '\u001f',
      ' ',
      '\u007f',
      '\u0080',
      '\u07ff',
      '\u0800',
      '\uffff',
      '😀',
      '\ud800',
      '\udbff',
      '\udc00',
      '\udfff',
    ]
    for (const kind of kinds)
      for (const partBytes of [MIN_PART_BYTES, MIN_PART_BYTES + 1, MIN_PART_BYTES + 5]) {
        const text = kind.repeat(12)
        const parts = partsOf(text, partBytes)
        expect(parts.join('')).toBe(text)
        for (const part of parts.slice(0, -1)) {
          expect(Buffer.byteLength(JSON.stringify(part)) - 2).toBeLessThanOrEqual(partBytes)
          expect(Buffer.byteLength(JSON.stringify(part + kind)) - 2).toBeGreaterThan(partBytes)
        }
      }
  })

  it('never ends a part between the two halves of a pair', () => {
    const text = '😀'.repeat(40)
    for (const part of partsOf(text, MIN_PART_BYTES + 1)) expect(part.length % 2).toBe(0)
  })

  it('refuses an offset past the end, inside a pair, and a bound too small to move', () => {
    expect(entryPart('abc', 4, 64)).toBeNull()
    expect(entryPart('a😀', 2, 64)).toBeNull()
    expect(entryPart('a\ud800\udc00', 2, 64)).toBeNull()
    expect(entryPart('a\udbff\udfff', 2, 64)).toBeNull()
    expect(entryPart('a\udc00\udc00', 2, 64)).toEqual({ part: '\udc00', next: null })
    expect(entryPart('abc', 0, MIN_PART_BYTES - 1)).toBeNull()
    expect(entryPart('abc', 3, 64)).toEqual({ part: '', next: null })
  })
})
