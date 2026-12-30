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
    ['a purpose of its own with more behind it', { purpose: 'x-qa query' }],
    ['a purpose with something before it', { purpose: 'my-x-qa' }],
    ['a purpose that is no text', { purpose: ['x-qa'] }],
    ['a length with more behind it', { dimensions: '256px' }],
    ['a length with a sign', { dimensions: '-256' }],
    ['a length that is a number', { dimensions: 256 }],
    ['a count that is none among counts', { documents: ['1', '0'] }],
    ['counts that are no list', { documents: '1' }],
    ['items that are no list', { items: 'a' }],
    ['a part that is no object', { items: [['a']] }],
    ['a part of no kind', { items: [[{ kind: 'sound', text: 'a' }]] }],
    ['a text that is a number', { items: [[{ kind: 'text', text: 1 }]] }],
    ['a text with more beside it', { items: [[{ kind: 'text', text: 'a', at: 1 }]] }],
    ['a medium with more beside it', { items: [[{ ...picture, text: 'a' }]] }],
    ['a medium of no reference', { items: [[{ kind: 'media', ref: { key: 'k' } }]] }],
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

  it('is told in words what stands there and what the model takes instead', () => {
    const said = (ask: object, over: Partial<EmbeddingProfile> = {}, bytes = 1_000_000) =>
      embeddingProblems({ ...PROFILE, ...over }, asked(ask), bytes).map(
        ({ at, given, takes }) => `${at}: ${given}; ${takes}`,
      )
    const paper = { kind: 'media', ref: { ...picture.ref, mediaType: 'application/pdf' } }
    const two = [text('a'), text('b')]
    expect(said({}, { needsPurpose: true })).toEqual(['purpose: none; it takes query, document'])
    expect(said({ purpose: 'query' }, { purposes: [] })).toEqual(['purpose: query; it takes none'])
    expect(said({ dimensions: '512' })).toEqual(['dimensions: 512; it takes 1024, 256'])
    expect(said({ form: 'many' })).toEqual(['form: many; it takes single'])
    expect(said({ documents: ['1'] })).toEqual(['documents: pieces of 1; it takes none'])
    expect(said({ items: two, documents: ['1', '1'] }, { documents: 'one' })).toEqual([
      'documents: pieces of 2; it takes pieces of one a call',
    ])
    expect(
      said(
        { items: [[paper, ...text('a')], text('b')] },
        { filesAlone: true, fuses: true, fileTypes: ['application/pdf'] },
      ),
    ).toEqual(['items: 2 items, one of them a file; it takes a file in a call by itself'])
    expect(said({ items: two }, { filesAlone: true })).toEqual([])
    expect(
      said({ items: [[...text('a'), picture], text('b')] }, { textApart: true, fuses: true }),
    ).toEqual(['items: 2 items, 1 of them media; it takes texts and media in calls apart'])
    expect(said({ items: [...two, ...two] })).toEqual([
      'items: 4 items; it takes at most 3 a call at 1024 dimensions',
    ])
    expect(said({ items: [[...text('a'), paper]] }, { fileTypes: ['text/csv'] })).toEqual([
      'items/0: 2 parts; it takes one part an item',
      'items/0/1: application/pdf; it takes text, image, text/csv',
    ])
    expect(said({ items: [[picture]] }, { input: ['text'] })).toEqual([
      'items/0/0: image; it takes text',
    ])
  })

  it('has as many vectors as fit to the byte, and no such bound where each token has one', () => {
    const packed = packVector(Array.from({ length: 256 }, () => 1))!.length + '"",'.length
    const ask = { ...asked({ items: [text('a'), text('b')] }), dimensions: '256' }
    expect(whereWrong(ask, {}, 2 * packed)).toEqual([])
    expect(whereWrong(ask, {}, 2 * packed - 1)).toEqual(['items'])
    expect(whereWrong({ ...ask, form: 'many' }, { forms: ['single', 'many'] }, 1)).toEqual([])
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

  it.each([
    ['another block', { id: 'other' }],
    ['what is no object', { text: '1' }],
    ['no space', { text: JSON.stringify({ form: 'single', vectors: [] }) }],
    ['no name', { text: JSON.stringify({ ...embeddings([]), space: { dimensions: '2' } }) }],
    ['no length', { text: JSON.stringify({ ...embeddings([]), space: { name: 'one' } }) }],
    ['no form', { text: JSON.stringify({ ...embeddings([]), form: 'sparse' }) }],
    ['no vectors', { text: JSON.stringify({ ...embeddings([]), vectors: {} }) }],
  ])('is not read out of a result of %s', (_label, over) => {
    const block = { ...embeddingsBlock(embeddings([])), ...over }
    expect(embeddingsOf([{ kind: 'sealed', block } as never])).toBeNull()
  })
})
