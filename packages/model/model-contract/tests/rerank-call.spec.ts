import { describe, expect, it } from 'vitest'
import {
  judgeRerankAsk,
  rankingBlock,
  rankingOf,
  rerankProblems,
  type RerankProfile,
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
const PROFILE: RerankProfile = {
  kind: 'rerank',
  input: ['text'],
  query: ['text'],
  maxDocuments: '2',
  maxDocumentTokens: '8192',
  overlong: 'cut',
  scores: 'any',
}
const ASK = { query: text('q'), documents: [text('a'), text('b')] }

describe('what is asked of a rerank model', () => {
  it.each([
    ['no query', { query: [] }],
    ['no documents', { documents: [] }],
    ['an empty document', { documents: [text('a'), text('')] }],
    ['the first none', { top: '0' }],
    ['blank instructions', { instructions: ' ' }],
    ['a line a score must pass', { threshold: '0.5' }],
  ])('is none with %s', (_label, ask) => {
    expect(judgeRerankAsk({ ...ASK, ...ask })).toBeNull()
  })

  it('is held to what the model says it takes, every place at once (MD-99)', () => {
    expect(rerankProblems(PROFILE, judgeRerankAsk({ ...ASK, top: '2' })!)).toEqual([])
    const ask = judgeRerankAsk({
      query: [picture],
      documents: [...ASK.documents, [...text('c'), picture]],
      top: '4',
      instructions: 'the French ones first',
    })!
    const where = (over: Partial<RerankProfile>) =>
      rerankProblems({ ...PROFILE, ...over }, ask).map(({ at }) => at)
    expect(where({})).toEqual([
      'documents',
      'top',
      'instructions',
      'query/0',
      'documents/2',
      'documents/2/1',
    ])
    expect(
      where({
        instructions: true,
        query: ['image'],
        input: ['text', 'image'],
        fuses: true,
        maxDocuments: '3',
      }),
    ).toEqual(['top'])
  })
})

it('a ranking is carried by one block neither the person nor the model sees', () => {
  const ranking = [
    { document: 1, score: 0.4 },
    { document: 0, score: -0.1 },
  ]
  const block = rankingBlock(ranking)
  expect(block).toMatchObject({ visibility: { toHuman: false, toModel: false } })
  const part = { kind: 'sealed', block } as never
  expect(rankingOf([part])).toEqual(ranking)
  expect(rankingOf([part, part])).toBeNull()
})
