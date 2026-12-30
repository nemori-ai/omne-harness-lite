import { describe, expect, it } from 'vitest'
import { random, randomText } from '../src/testing.ts'
import { soughtIn, soughtWith } from '../src/sought.ts'

const LIMITS = { own: 48, elsewhere: 96 }
const own = (text: string) => soughtIn(text, LIMITS.own)
const both = (text: string, elsewhere: string) => soughtWith(text, elsewhere, LIMITS)
const pieces = (text: string) => own(text).flatMap(word => word.pieces)

describe('the words of what is looked for', () => {
  it('are parted by spaces, folded, and freed of what only ends a sentence', () => {
    expect(own('  Which “Kernel”, exactly? ')).toEqual([
      { word: 'Which', pieces: ['which'] },
      { word: 'Kernel', pieces: ['kernel'] },
      { word: 'exactly', pieces: ['exactly'] },
    ])
  })

  it('are freed of the punctuation of any script', () => {
    expect(pieces('صيغة Chicago، ماذا؟ ¿Qué… —dijo— ठीक।')).toEqual([
      'صيغة',
      'chicago',
      'ماذا',
      'qué',
      'dijo',
      'ठीक',
    ])
  })

  it('keep the marks that are part of a name', () => {
    expect(pieces('--filter @a/b c++ v1.2 /tmp/x.ts')).toEqual([
      '--filter',
      '@a/b',
      'c++',
      'v1.2',
      '/tmp/x.ts',
    ])
  })

  it('go two characters at a time where a script has no spaces', () => {
    expect(own('触发线改成 40%。')).toEqual([
      { word: '触发线改成', pieces: ['触发', '发线', '线改', '改成'] },
      { word: '40%', pieces: ['40%'] },
    ])
    expect(pieces('把kernel重建')).toEqual(['把', 'kernel', '重建'])
    expect(pieces('ひらがな 한국어')).toEqual(['ひら', 'らが', 'がな', '한국', '국어'])
  })

  it('count once however often they are said', () => {
    expect(own('the The THE cat')).toEqual([
      { word: 'the', pieces: ['the'] },
      { word: 'cat', pieces: ['cat'] },
    ])
  })

  it('leave a single letter out unless nothing else is there', () => {
    expect(pieces('is a b tree')).toEqual(['is', 'tree'])
    expect(pieces('a b')).toEqual(['a', 'b'])
    expect(pieces('鑫 a 店名')).toEqual(['鑫', '店名'])
  })

  it('are none in blanks and bare punctuation, and bounded in a long text', () => {
    expect(own(' ?! 。 ')).toEqual([])
    expect(pieces('ab\u0001cd\u0002')).toEqual(['ab', 'cd'])
    expect(
      pieces(Array.from({ length: 90 }, (_, at) => `word${String(at)}`).join(' ')),
    ).toHaveLength(48)
  })
})

describe('words that stand for them in other languages', () => {
  it('are looked for as well, marked as not said by the asker, each once', () => {
    expect(both('邮箱 kernel', 'email Kernel')).toEqual([
      { word: '邮箱', pieces: ['邮箱'] },
      { word: 'kernel', pieces: ['kernel'] },
      { word: 'email', pieces: ['email'], elsewhere: true },
    ])
    expect(both(' ? ', 'email')).toEqual([])
  })

  it('take no room from what the asker said, and have their own', () => {
    const many = (name: string) => Array.from({ length: 120 }, (_, at) => `${name}${at}`).join(' ')
    const sought = both(many('own'), many('other'))
    expect(sought.filter(word => word.elsewhere === undefined)).toEqual(own(many('own')))
    expect(sought.filter(word => word.elsewhere === true)).toHaveLength(96)
    const rng = random(7)
    for (let turn = 0; turn < 500; turn += 1) {
      const text = Array.from({ length: 12 }, () => randomText(rng, 6)).join(' ')
      const other = Array.from({ length: 12 }, () => randomText(rng, 6)).join(' ')
      const alone = own(text)
      const joined = both(text, other)
      expect(joined.slice(0, alone.length)).toEqual(alone)
      const all = joined.flatMap(word => word.pieces)
      expect(new Set(all).size).toBe(all.length)
    }
  })
})
