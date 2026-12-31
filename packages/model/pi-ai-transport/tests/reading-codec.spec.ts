import { readJsonText, writeJsonText } from '@omne-harness/json-text'
import {
  judgeEmbeddingAsk,
  judgeRerankAsk,
  type EmbeddingAsk,
  type RerankAsk,
  type Supplier,
} from '@omne-harness/model-contract'
import { describe, expect, it } from 'vitest'
import type { PiMaterializedMedia } from '../src/index.ts'
import {
  bindEmbedding,
  bindRerank,
  type EmbeddingRecordData,
  type RerankRecordData,
} from '../src/reading/binding.ts'
import { embeddingCodec, rerankCodec } from '../src/reading/codec.ts'
import { mediaInputs } from '../src/reading/items.ts'
import { LIMITS } from './support/test-family.ts'

const HEAD = {
  name: 'vendor/reader',
  revision: '1',
  route: { provider: 'openrouter', model: 'vendor/reader' },
  status: 'current',
} as const
const SUPPLIER = { model: 'vendor/reader' } as Supplier
const ref = (mediaType: string) => ({
  storage: 's',
  key: mediaType,
  mediaType,
  bytes: '3',
  digest: `sha256:${'a'.repeat(64)}`,
})
const media = (mediaType: string) => ({ kind: 'media', ref: ref(mediaType) })
const text = (said: string) => ({ kind: 'text', text: said })
const readOf = (mediaType: string): PiMaterializedMedia =>
  ({ reference: ref(mediaType), mime: mediaType, bytes: Buffer.from('abc') }) as never
const TYPES = ['image/png', 'audio/mpeg', 'video/mp4', 'application/pdf']
const ALL_READ = TYPES.map(readOf)
const DATA = Buffer.from('abc').toString('base64')
const MEDIA = {
  image: { mediaTypes: ['image/png'], maxBytes: 9 },
  voice: { mediaTypes: ['audio/mpeg'], maxBytes: 9 },
  video: { mediaTypes: ['video/mp4'], maxBytes: 9 },
  file: { mediaTypes: ['application/pdf'], maxBytes: 9 },
} as const

const EMBEDDING: EmbeddingRecordData = {
  embedding: {
    input: ['text'],
    dimensions: ['1024', '256'],
    purposes: { query: 'search_query', document: 'search_document' },
    purposeField: 'input_type',
    forms: ['single', 'many'],
    space: 'one',
    maxItems: '9',
    maxItemTokens: '9',
    overlong: 'refused',
    media: MEDIA,
  },
}
type Encoding = ReturnType<ReturnType<typeof embeddingCodec>['encode']>
const bodyOf = (encoded: Encoding): unknown => {
  if (!('ok' in encoded)) return encoded
  return JSON.parse(writeJsonText(encoded.ok.body))
}
function embedding(
  endpoint: 'embeddings' | 'embeddings-jina',
  ask: object,
  over: Partial<EmbeddingRecordData['embedding']> = {},
  read = ALL_READ,
) {
  const record = { ...HEAD, embedding: { ...EMBEDDING.embedding, ...over } }
  const asked: EmbeddingAsk = judgeEmbeddingAsk({ items: [[text('a')], [text('b')]], ...ask })!
  const limits = { maxResultBytes: 1000, json: LIMITS.json }
  return bodyOf(
    embeddingCodec(bindEmbedding('t', record, SUPPLIER, endpoint), asked, limits).encode(read, []),
  )
}
const mixed = { items: [[text('a'), ...TYPES.map(media)], [text('b')]] }

describe('an embedding request on the wire', () => {
  it('to a gateway names the purpose in its words, and the length only where it is not the model’s own', () => {
    const base = { model: 'vendor/reader', input: ['a', 'b'], encoding_format: 'base64' }
    expect(embedding('embeddings', {})).toEqual(base)
    expect(embedding('embeddings', { dimensions: '1024' })).toEqual(base)
    expect(embedding('embeddings', { dimensions: '256', purpose: 'query' })).toEqual({
      ...base,
      dimensions: 256,
      input_type: 'search_query',
    })
    expect(embedding('embeddings', { documents: ['2'] })).toEqual({ ...base, input: [['a', 'b']] })
  })

  it('to a gateway holds the media of an item beside its words, as content parts, and then every item so', () => {
    expect(embedding('embeddings', mixed)).toMatchObject({
      input: [
        {
          content: [
            { type: 'text', text: 'a' },
            { type: 'image_url', image_url: { url: `data:image/png;base64,${DATA}` } },
            { type: 'input_audio', input_audio: { data: `data:audio/mpeg;base64,${DATA}` } },
            { type: 'input_video', input_video: { data: `data:video/mp4;base64,${DATA}` } },
            { type: 'input_file', input_file: { data: `data:application/pdf;base64,${DATA}` } },
          ],
        },
        { content: [{ type: 'text', text: 'b' }] },
      ],
    })
  })

  it('to Jina asks for floats in base64, for many vectors, and for pieces read together, by its own switches', () => {
    const own = {
      purposes: { query: 'retrieval.query' },
      purposeField: 'task',
      fixed: { truncate: false },
    }
    const base = { model: 'vendor/reader', input: ['a', 'b'], truncate: false }
    expect(embedding('embeddings-jina', { purpose: 'query', dimensions: '256' }, own)).toEqual({
      ...base,
      embedding_type: 'base64',
      dimensions: 256,
      task: 'retrieval.query',
    })
    expect(embedding('embeddings-jina', { form: 'many' }, own)).toEqual({
      ...base,
      embedding_type: 'base64',
      return_multivector: true,
    })
    expect(embedding('embeddings-jina', { documents: ['2'] }, own)).toEqual({
      ...base,
      embedding_type: 'base64',
      late_chunking: true,
    })
    expect(
      embedding('embeddings-jina', { items: [[media('image/png')], ...mixed.items] }, own),
    ).toMatchObject({
      input: [
        { image: `data:image/png;base64,${DATA}` },
        {
          content: [
            { text: 'a' },
            { image: expect.any(String) },
            { audio: expect.any(String) },
            { video: expect.any(String) },
            { pdf: expect.any(String) },
          ],
        },
        'b',
      ],
    })
  })

  it('shares the items out by the document they are pieces of, in their order', () => {
    const items = ['a', 'b', 'c'].map(said => [text(said)])
    expect(embedding('embeddings', { items, documents: ['1', '2'] })).toMatchObject({
      input: [['a'], ['b', 'c']],
    })
  })

  it('to Jina a file by itself is the whole input', () => {
    for (const items of [
      [[media('image/png')]],
      [[media('application/pdf'), text('a')]],
      [[media('application/pdf')], [text('a')]],
    ])
      expect(embedding('embeddings-jina', { items })).toMatchObject({ input: expect.any(Array) })
    expect(embedding('embeddings-jina', { items: [[media('application/pdf')]] })).toMatchObject({
      input: { pdf: `data:application/pdf;base64,${DATA}` },
    })
  })

  it('is not written where a purpose has no word, or a medium was not read (MD-99)', () => {
    const unwritten = (reason: string) => ({
      failure: { kind: 'invalid', field: 'request/ask', reason },
    })
    expect(embedding('embeddings', { purpose: 'clustering' })).toEqual(unwritten('purpose'))
    expect(embedding('embeddings', mixed, {}, [])).toEqual(unwritten('media-not-read'))
  })
})

const RERANK: RerankRecordData = {
  rerank: {
    input: ['text', 'image'],
    query: ['text'],
    maxDocuments: '9',
    maxDocumentTokens: '9',
    overlong: 'cut',
    scores: 'any',
    media: MEDIA,
  },
}
function rerank(endpoint: 'rerank' | 'rerank-jina', ask: object, read = ALL_READ) {
  const asked: RerankAsk = judgeRerankAsk({
    query: [text('q')],
    documents: [[text('a')], [text('b')]],
    ...ask,
  })!
  const binding = bindRerank('t', { ...HEAD, ...RERANK }, SUPPLIER, endpoint)
  return bodyOf(rerankCodec(binding, asked, { json: LIMITS.json }).encode(read, []))
}

describe('a rerank request on the wire', () => {
  const base = { model: 'vendor/reader', query: 'q', documents: ['a', 'b'] }
  it('names how many it wants only where told, and puts instructions before the query', () => {
    expect(rerank('rerank', {})).toEqual(base)
    expect(rerank('rerank', { top: '1', instructions: 'French first' })).toEqual({
      ...base,
      query: 'Instruction: French first\nQuery: q',
      top_n: 1,
    })
    expect(rerank('rerank-jina', {})).toEqual({ ...base, return_documents: false })
  })

  it('holds a picture beside the words of a document in one object to a gateway, and as Jina names it to Jina', () => {
    const documents = [[text('a'), media('image/png')], [media('image/png')]]
    const url = `data:image/png;base64,${DATA}`
    expect(rerank('rerank', { documents })).toMatchObject({
      documents: [{ text: 'a', image: url }, { image: url }],
    })
    expect(
      rerank('rerank-jina', { documents: [[media('image/png')]], query: [media('image/png')] }),
    ).toMatchObject({
      query: { image: url },
      documents: [{ image: url }],
    })
    expect(rerank('rerank', { documents }, [])).toMatchObject({
      failure: { reason: 'media-not-read' },
    })
  })
})

it('the media of a request are read once each, by what the record says of their kind', () => {
  const items = judgeEmbeddingAsk({ items: [...mixed.items, [media('image/png')]] })!.items
  const edge = { maxWidth: 2000, maxHeight: 2000 }
  expect(mediaInputs(items, MEDIA)?.map(({ limits }) => limits)).toEqual([
    { ...MEDIA.image, image: edge },
    { ...MEDIA.voice, image: null },
    { ...MEDIA.video, image: null },
    { ...MEDIA.file, image: null },
  ])
  expect(mediaInputs(items, { image: MEDIA.image })).toBeNull()
})

describe('the account of an answer', () => {
  const accounting = { place: 'openrouter', costUnit: 'credit' } as const
  const accountOf = (usage: object, over: object = {}): unknown => {
    const asked = judgeRerankAsk({ query: [text('q')], documents: [[text('a')]] })!
    const binding = bindRerank('t', { ...HEAD, ...RERANK }, SUPPLIER, 'rerank')
    const decoder = rerankCodec(binding, asked, { json: LIMITS.json }).createDecoder(accounting)
    const body = { results: [{ index: 0, relevance_score: 1 }], usage, ...over }
    const read = readJsonText(JSON.stringify(body), LIMITS.json)
    if (read.kind !== 'ok') throw new Error(read.kind)
    const accepted = decoder.accept({ kind: 'data', value: read.value } as never)
    if (!('ok' in accepted)) throw new Error(JSON.stringify(accepted))
    const account = accepted.ok.find(fact => fact.kind === 'account')
    return account?.kind === 'account' ? account.value : undefined
  }

  it('says what the upstream counted in the unit it counted in, and makes up no tokens (A7)', () => {
    expect(accountOf({ total_tokens: 41, cost: 0.000002 }, { provider: 'Voyage' })).toEqual({
      usage: [{ name: 'input', state: 'known', lexeme: '41', unit: 'token' }],
      cost: [{ state: 'known', lexeme: '0.000002', unit: 'credit', source: 'billable' }],
      trimmed: { state: 'unknown', unit: 'token' },
      place: 'openrouter/Voyage',
      duration: { state: 'unknown' },
      revision: '1',
    })
    expect(accountOf({ search_units: 1 })).toMatchObject({
      usage: [{ name: 'search', state: 'known', lexeme: '1', unit: 'search' }],
      place: 'openrouter',
    })
    expect(accountOf({ search_units: 1, total_tokens: 41 })).toMatchObject({
      usage: [{ name: 'input', state: 'known', lexeme: '41', unit: 'token' }],
    })
    expect(accountOf({})).toMatchObject({
      usage: [{ name: 'input', state: 'unknown', unit: 'token' }],
      cost: [{ state: 'unknown', unit: 'credit', source: 'billable' }],
    })
  })
})

describe('the one body of an answer (MD-95, MD-98)', () => {
  const answer = (results: readonly object[]) => {
    const read = readJsonText(JSON.stringify({ results }), LIMITS.json)
    if (read.kind !== 'ok') throw new Error(read.kind)
    return { kind: 'data', value: read.value } as never
  }
  const decoderOfOne = () => {
    const asked = judgeRerankAsk({ query: [text('q')], documents: [[text('a')]] })!
    const binding = bindRerank('t', { ...HEAD, ...RERANK }, SUPPLIER, 'rerank')
    return rerankCodec(binding, asked, { json: LIMITS.json }).createDecoder({
      place: 'openrouter',
      costUnit: 'credit',
    })
  }
  const whole = answer([{ index: 0, relevance_score: 1 }])
  const fault = (diagnostic: string) => ({
    failure: { cause: 'upstream-protocol', diagnostic, upstreamStatus: null },
  })

  it('is taken once, whole, and only then has the call ended well', () => {
    const decoder = decoderOfOne()
    expect(decoder.end()).toEqual(fault('no-answer'))
    expect(decoder.accept(whole)).toMatchObject({
      ok: [
        { kind: 'block-open', content: 'text' },
        { kind: 'block-delta', delta: '[{"document":0,"score":1}]' },
        { kind: 'block-seal', block: { id: 'ranking' } },
        { kind: 'account' },
      ],
    })
    expect(decoder.end()).toEqual({
      ok: [{ kind: 'ended', termination: { kind: 'completed', reason: 'stop' } }],
    })
    expect(decoder.accept(whole)).toEqual(fault('second-body'))
  })

  it('gives nothing where it does not match what was asked, or is no data', () => {
    const decoder = decoderOfOne()
    expect(decoder.accept(answer([]))).toEqual(fault('answer-does-not-match'))
    expect(decoder.accept({ kind: 'done' } as never)).toEqual(fault('second-body'))
    expect(decoder.end()).toEqual(fault('no-answer'))
  })
})
