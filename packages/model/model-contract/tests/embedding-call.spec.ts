import { describe, expect, it } from 'vitest'
import {
  embeddingProblems,
  embeddingsBlock,
  embeddingsOf,
  floatsOf,
  judgeEmbeddingAsk,
  packVector,
  similarityOf,
  type EmbeddingAsk,
  type EmbeddingProfile,
  type Embeddings,
} from '../src/index.ts'

const text = (said: string) => [{ kind: 'text', text: said }]
const picture = {
  kind: 'media',
  ref: {
    storage: 's',
    key: 'k',
    mediaType: 'image/png',
    bytes: '10',
    digest: `sha256:${'a'.repeat(64)}`,
  },
}
const PROFILE: EmbeddingProfile = {
  kind: 'embedding',
  input: ['text', 'image'],
  dimensions: ['1024', '256'],
  purposes: ['query', 'document'],
  forms: ['single'],
  space: 'one',
  maxItems: '3',
  maxItemTokens: '8192',
  overlong: 'refused',
}
const asked = (ask: object) => judgeEmbeddingAsk({ items: [text('a')], ...ask })!
const whereWrong = (ask: EmbeddingAsk, over: Partial<EmbeddingProfile> = {}, bytes = 1_000_000) =>
  embeddingProblems({ ...PROFILE, ...over }, ask, bytes).map(({ at }) => at)

describe('what is asked of an embedding model', () => {
  it.each([
    ['no items', { items: [] }],
    ['an item of nothing', { items: [[]] }],
    ['a text of blanks', { items: [text(' \n')] }],
    ['a field it does not know', { model: 'x' }],
    ['a purpose of no name', { purpose: 'searching' }],
    ['a length that is none', { dimensions: '0' }],
    [
      'documents that do not share all items out',
      { items: [text('a'), text('b')], documents: ['1'] },
    ],
    ['a form it does not know', { form: 'sparse' }],
  ])('is none with %s', (_label, ask) => {
    expect(judgeEmbeddingAsk({ items: [text('a')], ...ask })).toBeNull()
  })

  it('stands as it was written', () => {
    const ask = {
      items: [[...text('a'), picture], text('b'), text('c')],
      purpose: 'x-qa-query',
      dimensions: '256',
      documents: ['1', '2'],
      form: 'many',
    }
    expect(judgeEmbeddingAsk(ask)).toEqual(ask)
  })

  it('is held to what the model says it takes, every place at once (MD-99)', () => {
    expect(whereWrong(asked({ purpose: 'query', dimensions: '256' }))).toEqual([])
    const ask = asked({
      items: [[...text('a'), picture], text('b'), text('c'), text('d')],
      purpose: 'clustering',
      dimensions: '512',
      documents: ['4'],
      form: 'many',
    })
    expect(whereWrong(ask)).toEqual([
      'purpose',
      'dimensions',
      'form',
      'documents',
      'items',
      'items/0',
    ])
    expect(
      whereWrong(ask, {
        fuses: true,
        documents: 'one',
        forms: ['single', 'many'],
        maxItems: '4',
        input: ['text'],
      }),
    ).toEqual(['purpose', 'dimensions', 'items/0/1'])
  })

  it('is told what for where the model places nothing before, and keeps files and documents apart where it must', () => {
    expect(whereWrong(asked({}), { needsPurpose: true })).toEqual(['purpose'])
    expect(whereWrong(asked({ purpose: 'query' }), { needsPurpose: true })).toEqual([])
    const pieces = asked({ items: [text('a'), text('b')], documents: ['1', '1'] })
    expect(whereWrong(pieces, { documents: 'one' })).toEqual(['documents'])
    expect(whereWrong(pieces, { documents: 'several' })).toEqual([])
    const paper = { kind: 'media', ref: { ...picture.ref, mediaType: 'application/pdf' } }
    const files = { fileTypes: ['application/pdf'], filesAlone: true } as const
    expect(whereWrong(asked({ items: [[paper], text('b')] }), files)).toEqual(['items'])
    expect(whereWrong(asked({ items: [[paper]] }), files)).toEqual([])
    expect(whereWrong(asked({ items: [[paper]] }))).toEqual(['items/0/0'])
    const apart = { textApart: true } as const
    expect(whereWrong(asked({ items: [[picture], text('b')] }), apart)).toEqual(['items'])
    expect(whereWrong(asked({ items: [[picture], [picture]] }), apart)).toEqual([])
    expect(whereWrong(asked({ items: [text('a'), text('b')] }), apart)).toEqual([])
  })

  it('is refused where its vectors would not fit in one result', () => {
    const ask = asked({ items: [text('a'), text('b')] })
    expect(whereWrong(ask, {}, 10_000)).toEqual(['items'])
    expect(whereWrong({ ...ask, dimensions: '256' }, {}, 10_000)).toEqual([])
  })
})

const embeddings = (
  vectors: readonly string[],
  over = {},
): Extract<Embeddings, { form: 'single' }> => ({
  space: { name: 'one', dimensions: '2', ...over },
  form: 'single',
  vectors,
})

describe('a vector', () => {
  it('comes back as it went in, at unit length (MD-96)', () => {
    for (let round = 1; round < 50; round += 1) {
      const numbers = Array.from(
        { length: 1 + round * 7 },
        (_, at) => Math.sin(round * 31 + at * 7.3) * 10 ** ((round % 9) - 4),
      )
      const back = floatsOf(packVector(numbers)!)!
      const length = Math.hypot(...numbers)
      expect(back).toHaveLength(numbers.length)
      for (const [at, value] of numbers.entries()) expect(back[at]).toBeCloseTo(value / length, 5)
    }
  })

  it.each([[[0, 0]], [[Number.NaN, 1]], [[Infinity, 1]], [[]]])('is none of %j', numbers => {
    expect(packVector(numbers)).toBeNull()
  })

  it.each(['%%%', btoa('abc')])('is not read out of %j', packed => {
    expect(floatsOf(packed)).toBeNull()
  })

  it('is compared within its space only (MD-97)', () => {
    const left = embeddings([packVector([1, 0])!, packVector([1, 1])!])
    expect(similarityOf(left, 0, left, 1)).toBeCloseTo(Math.SQRT1_2, 6)
    expect(similarityOf(left, 0, embeddings(left.vectors, { name: 'other' }), 0)).toBeNull()
    expect(similarityOf(left, 0, embeddings(left.vectors, { dimensions: '3' }), 0)).toBeNull()
    expect(similarityOf(left, 0, left, 9)).toBeNull()
  })

  it('is carried by one block neither the person nor the model sees (MD-100)', () => {
    const held = embeddings([packVector([3, 4])!])
    const block = embeddingsBlock(held)
    expect(block).toMatchObject({ visibility: { toHuman: false, toModel: false } })
    const part = { kind: 'sealed', block } as never
    expect(embeddingsOf([part])).toEqual(held)
    expect(embeddingsOf([part, part])).toBeNull()
    expect(embeddingsOf([])).toBeNull()
  })
})
