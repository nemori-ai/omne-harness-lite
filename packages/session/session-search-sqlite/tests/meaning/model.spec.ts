import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { random, randomText } from '@omne-harness/session-search/testing'
import { nearnessTo, packed, packedBytes } from '../../src/meaning/packing.ts'
import { piecesOf } from '../../src/meaning/pieces.ts'
import { openTableModel } from '../../src/meaning/table-model.ts'
import { createTokenizer } from '../../src/meaning/tokenizer.ts'
import { createVocabulary, piecesIn } from '../../src/meaning/vocabulary.ts'
import { DIMENSIONS, temporary, tokenOf, tokenizerFile, writeModel } from './fixture.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})
const modelIn = (seed?: number) => {
  const root = temporary('model')
  roots.push(root)
  return writeModel(root, seed)
}

describe('the vocabulary', () => {
  const PIECES: readonly (readonly [string, number])[] = [
    ['a "quoted" \\ one', 7],
    ['}', 0],
    ['##ker', 12],
    ['ker', 3],
    ['核', 41],
  ]
  const file = JSON.stringify({
    added_tokens: [1],
    model: { type: 'WordPiece', vocab: Object.fromEntries(PIECES), unk_token: '}' },
  })

  it('is read the same wherever its file is cut, and what stands around it is left whole', () => {
    for (let size = 1; size <= file.length; size += 1) {
      const parts = Array.from({ length: Math.ceil(file.length / size) }, (_, at) =>
        file.slice(at * size, (at + 1) * size),
      )
      let around = ''
      expect([...piecesIn(parts, rest => (around = rest))]).toEqual(PIECES)
      expect(JSON.parse(around)).toEqual({
        added_tokens: [1],
        model: { type: 'WordPiece', vocab: {}, unk_token: '}' },
      })
    }
  })

  it('finds what a map of the same pieces holds, and nothing else', () => {
    const rng = random(5)
    const words = Array.from({ length: 3000 }, () =>
      randomText(rng, 1 + Math.floor(rng.next() * 6)),
    )
    const held = new Map(words.slice(0, 1500).map((word, at) => [word, at * 3]))
    const { find, longest } = createVocabulary(held)
    expect(longest).toBe(Math.max(...[...held.keys()].map(word => word.length)))
    for (const word of words)
      for (const cut of new Set([0, Math.min(1, word.length), word.length]))
        expect(find(word.slice(0, cut), `x${word}y`, 1 + cut, 1 + word.length)).toBe(
          held.get(word) ?? -1,
        )
  })
})

describe('the tokens of a text', () => {
  const tokensOf = createTokenizer([JSON.stringify(tokenizerFile)])
  it.each([
    ['words, in lower case, freed of marks', 'The Kernel!', ['the', 'kernel', '!']],
    ['the longest pieces of a word', 'cores kers', ['core', '##s', 'ker', '##s']],
    ['unknown when a part of the word is', 'coresx the', ['[UNK]', 'the']],
    ['whole words as they stand, the longest first', '重建内核', ['重建内核']],
    ['whole words between others', 'the重建core カーネル', ['the', '重建', 'core', 'カーネル']],
    ['one character where no whole word fits', '建重', ['建', '重']],
    ['nothing for control characters', '\u0000co\u200bre\u0007', ['core']],
    ['none in blanks', ' \n\t', []],
  ])('are %s', (_label, text, pieces) => {
    expect(tokensOf(text, 99)).toEqual(pieces.map(tokenOf))
  })

  it('are as many as asked for at most, and a word too long is taken in parts', () => {
    expect(tokensOf('the core is old', 2)).toEqual([tokenOf('the'), tokenOf('core')])
    expect(tokensOf(`${'s'.repeat(100)}core`, 9)).toEqual([tokenOf('[UNK]'), tokenOf('core')])
    expect(() =>
      createTokenizer([
        JSON.stringify({ ...tokenizerFile, model: { ...tokenizerFile.model, type: 'BPE' } }),
      ]),
    ).toThrow('BPE')
  })
})

describe('the vector of a text', () => {
  it('is the middle of its tokens, of length one', () => {
    const { vectorOf, dimensions } = openTableModel(modelIn())
    expect(dimensions).toBe(DIMENSIONS)
    const [one, other, both] = ['kernel', 'bird', 'bird kernel'].map(vectorOf)
    const length = (vector: Float32Array) => Math.hypot(...vector)
    expect(length(both!)).toBeCloseTo(1, 5)
    const dot = (left: Float32Array, right: Float32Array) =>
      left.reduce((sum, value, at) => sum + value * right[at]!, 0)
    expect(dot(both!, one!) + dot(both!, other!)).toBeGreaterThan(dot(one!, other!) + 1)
    expect(vectorOf(' ')).toEqual(new Float32Array(DIMENSIONS))
  })

  it('is refused from a file that holds no such table, or not all of it', () => {
    const directory = modelIn()
    const file = join(directory, 'model.safetensors')
    const bytes = readFileSync(file)
    writeFileSync(file, bytes.subarray(0, -5))
    expect(() => openTableModel(directory)).toThrow('cut short')
    writeFileSync(file, Buffer.from(bytes.toString('latin1').replace('"I8"', '"F8"'), 'latin1'))
    expect(() => openTableModel(directory)).toThrow('small whole numbers')
  })
})

describe('packed vectors', () => {
  it('come as near as the numbers they keep say', () => {
    const rng = random(11)
    const some = (count: number) =>
      Float32Array.from({ length: count }, () => rng.below(2001) - 1000)
    for (let turn = 0; turn < 200; turn += 1) {
      const count = 1 + rng.below(20)
      const [asked, held] = [some(count), some(count)]
      const sizes = [...held].map(Math.abs).sort((left, right) => left - right)
      const middle = (sizes[(count - 1) >> 1]! + sizes[count >> 1]!) / 2
      const levels = [...held].map(
        value => (value < 0 ? -1 : 1) * (Math.abs(value) > middle ? 2 : 1),
      )
      // The numbers past the end of a last byte are held as the lowest level, and add nothing asked for.
      const spare = packedBytes(count) * 4 - count
      const square = levels.reduce((sum, level) => sum + level * level, spare * 4)
      const near =
        levels.reduce((sum, level, at) => sum + level * asked[at]!, 0) / Math.sqrt(square)
      const lead = new Uint8Array([255, ...packed(held)])
      expect(nearnessTo(asked)(lead, 1)).toBeCloseTo(near, 1)
    }
  })
})

describe('the pieces of a text', () => {
  const limits = { characters: 40, most: 1000 }
  it('are the text itself while it is short', () => {
    expect(piecesOf('short', limits)).toEqual([{ start: 0, text: 'short' }])
    expect(piecesOf('', limits)).toEqual([{ start: 0, text: '' }])
  })

  it('cover all of it, each a stretch of it that starts before the last one ends', () => {
    const rng = random(5)
    for (let turn = 0; turn < 300; turn += 1) {
      const text = Array.from({ length: rng.below(60) }, () => randomText(rng, 9)).join(
        rng.below(2) === 0 ? ' ' : '。',
      )
      let end = 0
      for (const [at, piece] of piecesOf(text, limits).entries()) {
        expect(text.startsWith(piece.text, piece.start)).toBe(true)
        expect(piece.start).toBeLessThanOrEqual(end)
        expect(at === 0 || piece.start + piece.text.length > end).toBe(true)
        end = piece.start + piece.text.length
      }
      expect(end).toBe(text.length)
    }
  })

  it('end where the text pauses, are shorter in Han characters, and no more than asked for', () => {
    const [first] = piecesOf(`${'a'.repeat(30)}. ${'b'.repeat(60)}`, limits)
    expect(first!.text).toBe(`${'a'.repeat(30)}. `)
    expect(piecesOf('重'.repeat(99), limits)[0]!.text).toHaveLength(16)
    expect(piecesOf('a'.repeat(999), { ...limits, most: 2 })).toHaveLength(2)
  })
})
