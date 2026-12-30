import { describe, expect, it } from 'vitest'
import { random, randomText } from '../src/testing.ts'
import { soughtIn, soughtWith } from '../src/sought.ts'

const pieces = (text: string) => soughtIn(text).flatMap(word => word.pieces)

describe('the words of what is looked for', () => {
  it('are parted by spaces, folded, and freed of what only ends a sentence', () => {
    expect(soughtIn('  Which “Kernel”, exactly? ')).toEqual([
      { word: 'Which', pieces: ['which'] },
      { word: 'Kernel', pieces: ['kernel'] },
      { word: 'exactly', pieces: ['exactly'] },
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
    expect(soughtIn('触发线改成 40%。')).toEqual([
      { word: '触发线改成', pieces: ['触发', '发线', '线改', '改成'] },
      { word: '40%', pieces: ['40%'] },
    ])
    expect(pieces('把kernel重建')).toEqual(['把', 'kernel', '重建'])
    expect(pieces('ひらがな 한국어')).toEqual(['ひら', 'らが', 'がな', '한국', '국어'])
  })

  it('count once however often they are said', () => {
    expect(soughtIn('the The THE cat')).toEqual([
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
    expect(soughtIn(' ?! 。 ')).toEqual([])
    expect(pieces('ab\u0001cd\u0002')).toEqual(['ab', 'cd'])
    expect(
      pieces(Array.from({ length: 90 }, (_, at) => `word${String(at)}`).join(' ')),
    ).toHaveLength(48)
  })
})

describe('words that stand for them in other languages', () => {
  it('are looked for as well, marked as not said by the asker, each once', () => {
    expect(soughtWith('邮箱 kernel', 'email Kernel')).toEqual([
      { word: '邮箱', pieces: ['邮箱'] },
      { word: 'kernel', pieces: ['kernel'] },
      { word: 'email', pieces: ['email'], elsewhere: true },
    ])
    expect(soughtWith(' ? ', 'email')).toEqual([])
  })

  it('take no room from what the asker said, and have their own', () => {
    const many = (name: string) => Array.from({ length: 80 }, (_, at) => `${name}${at}`).join(' ')
    const sought = soughtWith(many('own'), many('other'))
    expect(sought.filter(word => word.elsewhere === undefined)).toEqual(soughtIn(many('own')))
    expect(sought.filter(word => word.elsewhere === true)).toHaveLength(48)
    const rng = random(7)
    for (let turn = 0; turn < 500; turn += 1) {
      const text = Array.from({ length: 12 }, () => randomText(rng, 6)).join(' ')
      const other = Array.from({ length: 12 }, () => randomText(rng, 6)).join(' ')
      const own = soughtIn(text)
      const both = soughtWith(text, other)
      expect(both.slice(0, own.length)).toEqual(own)
      const all = both.flatMap(word => word.pieces)
      expect(new Set(all).size).toBe(all.length)
    }
  })
})
