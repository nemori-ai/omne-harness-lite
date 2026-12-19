import { describe, expect, it } from 'vitest'
import { commandTextBytes, textChunks } from '@omne-harness/sql-contract'

describe('textChunks', () => {
  it('cuts any text into chunks that join back to it, each within the budget once written into a command', () => {
    const alphabet = ['a', 'Z', '"', '\\', '\n', '\u0001', '中', 'é', '😀', '👨‍👩‍👧', ' ']
    let seed = 20261217
    const next = (below: number): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % below
    }
    for (let round = 0; round < 400; round += 1) {
      const text = Array.from({ length: next(300) }, () => alphabet[next(alphabet.length)]).join('')
      const bytes = 14 + next(280)
      const chunks = textChunks(text, bytes)
      expect(chunks.join('')).toBe(text)
      for (const chunk of chunks) {
        expect(chunk.length).toBeGreaterThan(0)
        expect(commandTextBytes(chunk)).toBeLessThanOrEqual(bytes)
        expect(chunk.isWellFormed()).toBe(true)
      }
    }
  })

  it('counts the bytes a text takes inside a command: quotes and escapes with it', () => {
    expect(commandTextBytes('ab')).toBe(4)
    expect(commandTextBytes('a"b')).toBe(6)
    expect(commandTextBytes('中')).toBe(5)
    expect(commandTextBytes('\u0001')).toBe(8)
  })

  it('keeps a surrogate pair in one chunk, and cuts no text into more chunks than its length', () => {
    expect(textChunks('😀😀😀', 6)).toEqual(['😀', '😀', '😀'])
    expect(textChunks('', 16)).toEqual([])
    expect(textChunks('abcdef', 5)).toEqual(['abc', 'def'])
  })
})
