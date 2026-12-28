import { describe, expect, it } from 'vitest'
import { SNIPPET_CONTEXT } from '../src/index.ts'
import { placeOfWords } from '../src/words.ts'

const shown = (text: string, ...words: string[]) => {
  const span = placeOfWords(text, words)
  return span && text.slice(span.start, span.end)
}

/** Every choice of one place for each word: the narrowest. */
function narrowest(text: string, words: readonly string[]): number | null {
  const places = words.map(word =>
    Array.from(text, (_, at) => at).filter(at => text.startsWith(word, at)),
  )
  const widths = (at: number, low: number, high: number): number => {
    if (at === words.length) return high - low
    const ends = places[at]!.map(start =>
      widths(at + 1, Math.min(low, start), Math.max(high, start + words[at]!.length)),
    )
    return Math.min(...ends)
  }
  const width = widths(0, Infinity, 0)
  return width === Infinity ? null : width
}

describe('where the words of a search stand in a text (SH-11)', () => {
  it('is where they stand together, not where one of them comes first', () => {
    const text = `Running late. ${'x '.repeat(60)}then pnpm run build --filter app, and on`
    expect(shown(text.toLowerCase(), 'pnpm', 'run', 'build', '--filter', 'app')).toBe(
      'pnpm run build --filter app',
    )
    expect(shown('one two; far three', 'two', 'one', 'three')).toBe('one two')
    expect(shown('three, then one two', 'one', 'two', 'three')).toBe('three')
  })

  it('is the first of the places a snippet shows whole, and the closest when none is', () => {
    const far = '.'.repeat(SNIPPET_CONTEXT)
    expect(placeOfWords('a....b ab', ['a', 'b'])?.start).toBe(0)
    expect(placeOfWords(`a${far}b${far}${far}a..b`, ['a', 'b'])?.start).toBe(3 * far.length + 2)
    expect(placeOfWords(`a${far}${far}b${far}a`, ['a', 'b'])?.start).toBe(2 * far.length + 1)
  })

  it('is one word where it first stands, however long it is, and null when a word is missing', () => {
    const long = 'l'.repeat(SNIPPET_CONTEXT * 2)
    expect(placeOfWords(`- ${long} ${long}`, [long])).toEqual({ start: 2, end: 2 + long.length })
    expect(placeOfWords('a b', ['a', 'c'])).toBeNull()
    expect(shown('say it it', 'it', 'it')).toBe('it')
  })

  it('finds a place as narrow as any there is', () => {
    let seed = 7
    const next = (below: number) => (seed = (seed * 48271) % 2147483647) % below
    for (let round = 0; round < 400; round += 1) {
      const gap = '.'.repeat(SNIPPET_CONTEXT)
      const text = Array.from({ length: 14 }, () => ['a', 'b', 'c', 'ab', gap][next(5)]).join('')
      const words = ['a', 'b', 'c'].slice(0, 2 + next(2))
      const least = narrowest(text, words)
      const place = placeOfWords(text, words)
      expect(place === null).toBe(least === null)
      if (place === null || least === null) continue
      const window = text.slice(place.start, place.start + Math.max(least, SNIPPET_CONTEXT))
      expect(words.every(word => window.includes(word))).toBe(true)
    }
  })

  it('does not go through every place of a word that is everywhere', () => {
    const text = `${'a'.repeat(2_000_000)}z`
    const from = performance.now()
    expect(shown(text, 'a', 'z')).toBe('az')
    expect(performance.now() - from).toBeLessThan(500)
  })
})
