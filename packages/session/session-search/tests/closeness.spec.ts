import { describe, expect, it } from 'vitest'
import { closenessOf as closeBy, passageOf, weightOf, type Weighed } from '../src/closeness.ts'
import { SNIPPET_WIDE, type Snippet } from '../src/index.ts'
import { random } from './support.ts'

const even = (...pieces: string[]): Weighed[] => pieces.map(piece => ({ piece, weight: 1 }))
const RANKING = { k1: 1.2, b: 0.75, usualLength: 1500 }
const closenessOf = (text: string, pieces: readonly Weighed[], ranking = RANKING) =>
  closeBy(text, pieces, ranking)
const score = (text: string, pieces: readonly Weighed[]) => closenessOf(text, pieces)?.score ?? 0
const whole = ({ before, match, after, rest = [] }: Snippet) =>
  before + match + after + rest.map(piece => piece.match + piece.after).join('')
const marked = ({ match, rest = [] }: Snippet) => [match, ...rest.map(piece => piece.match)]

describe('how close a text comes', () => {
  it('is more the rarer the word, and never less than nothing', () => {
    expect(weightOf(1000, 1)).toBeGreaterThan(weightOf(1000, 10))
    expect(weightOf(1000, 10)).toBeGreaterThan(weightOf(1000, 900))
    expect(weightOf(1000, 1000)).toBeGreaterThan(0)
    expect(weightOf(3, 9)).toBeGreaterThan(0)
  })

  it('is what BM25 gives with its usual constants', () => {
    expect(weightOf(100, 1)).toBeCloseTo(Math.log(1 + 99.5 / 1.5), 12)
    const text = 'aa aa'.padEnd(3000, '.')
    expect(score(text, [{ piece: 'aa', weight: 3 }])).toBeCloseTo((3 * 2 * 2.2) / (2 + 2.1), 12)
  })

  it('is more with one word more, whatever the words weigh (SH-12)', () => {
    const rng = random(5)
    for (let round = 0; round < 300; round += 1) {
      const pieces = ['aa', 'bb', 'cc', 'dd'].map(piece => ({ piece, weight: rng.next() * 9 }))
      const text = Array.from({ length: 1 + rng.below(30) }, () =>
        rng.pick(['aa', 'bb', 'xx']),
      ).join(' ')
      const more = text.replace('xx', 'cc')
      if (more === text) continue
      expect(score(more, pieces), text).toBeGreaterThan(score(text, pieces))
    }
  })

  it('goes by the ranking it is given', () => {
    const pieces = even('aa')
    const long = `aa ${'-- '.repeat(900)}`
    const by = (more: object) => closenessOf(long, pieces, { ...RANKING, ...more })!.score
    expect(by({ b: 0 })).toBeCloseTo(closenessOf('aa', pieces, { ...RANKING, b: 0 })!.score)
    expect(by({ usualLength: 6000 })).toBeGreaterThan(by({}))
  })

  it('gains less from each time a word is said again, and is less in a long text', () => {
    const pieces = even('aa')
    const [once, twice, thrice] = ['aa -- --', 'aa aa --', 'aa aa aa'].map(text =>
      score(text, pieces),
    )
    expect(twice! - once!).toBeGreaterThan(thrice! - twice!)
    expect(score(`aa${'.'.repeat(9000)}`, pieces)).toBeLessThan(score('aa', pieces))
  })

  it('says which of the pieces it holds, and is none without one', () => {
    expect(closenessOf('cc aa', even('aa', 'bb', 'cc'))?.found).toEqual([0, 2])
    expect(closenessOf('xx', even('aa'))).toBeNull()
  })
})

describe('the passage shown of a text', () => {
  it('is where the most telling pieces stand together, each marked', () => {
    const text = `Kernel once. ${'x '.repeat(400)}we REBUILT the Kernel for cu13 then. ${'y '.repeat(400)}`
    const shown = passageOf(text, text.toLowerCase(), even('kernel', 'rebuilt', 'cu13'))
    expect(marked(shown)).toEqual(['REBUILT', 'Kernel', 'cu13'])
    expect(text).toContain(whole(shown))
    expect(whole(shown).length).toBeLessThanOrEqual(SNIPPET_WIDE + 8)
  })

  it('marks pieces that touch or lie over each other as one', () => {
    const text = '后来触发线改成四十'
    expect(marked(passageOf(text, text, even('触发', '发线', '线改')))).toEqual(['触发线改'])
  })

  it('weighs its best window like every window tried by hand', () => {
    const rng = random(11)
    const width = Math.floor(SNIPPET_WIDE * 0.7)
    for (let round = 0; round < 120; round += 1) {
      const pieces = ['aa', 'bb', 'cc'].map(piece => ({ piece, weight: 1 + rng.below(5) }))
      const gaps = ['.'.repeat(30), '.'.repeat(120), ' ']
      const text = Array.from({ length: 12 }, () => rng.pick([...gaps, 'aa', 'bb', 'cc'])).join('')
      if (closenessOf(text, pieces) === null) continue
      const held = (part: string) =>
        pieces.reduce((sum, one) => sum + (part.includes(one.piece) ? one.weight : 0), 0)
      const best = Math.max(...Array.from(text, (_, at) => held(text.slice(at, at + width))))
      const shown = marked(passageOf(text, text, pieces)).join('\0')
      expect(held(shown), text).toBe(best)
    }
  })

  it('never cuts a character in two', () => {
    const text = `${'😀'.repeat(300)}aa${'😀'.repeat(300)}`
    expect(whole(passageOf(text, text, even('aa')))).not.toMatch(/\p{Cs}/u)
  })
})
