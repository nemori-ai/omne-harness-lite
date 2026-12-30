import type { EmbeddingRecord, RerankRecord } from '@omne-harness/pi-ai-transport/family-kit'

const MEGABYTE = 1024 * 1024
const PICTURES = {
  image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 5 * MEGABYTE },
} as const
const headOf = (model: string) =>
  ({ name: model, revision: '1', route: { provider: 'jina', model }, status: 'current' }) as const
/** Too long a text is refused, not cut. */
const REFUSING = { truncate: false }

const omni = (
  model: string,
  dimensions: EmbeddingRecord['embedding']['dimensions'],
  maxItemTokens: string,
): EmbeddingRecord => ({
  ...headOf(model),
  embedding: {
    input: ['text', 'image', 'voice', 'video'],
    fileTypes: ['application/pdf'],
    dimensions,
    purposes: {
      query: 'retrieval.query',
      document: 'retrieval.passage',
      similarity: 'text-matching',
      classification: 'classification',
      clustering: 'clustering',
    },
    purposeField: 'task',
    forms: ['single'],
    space: model,
    maxItems: '1024',
    maxItemTokens,
    overlong: 'refused',
    fuses: true,
    filesAlone: true,
    media: {
      ...PICTURES,
      voice: { mediaTypes: ['audio/wav', 'audio/mpeg'], maxBytes: 8 * MEGABYTE },
      video: { mediaTypes: ['video/mp4'], maxBytes: 8 * MEGABYTE },
      file: { mediaTypes: ['application/pdf'], maxBytes: 8 * MEGABYTE },
    },
    fixed: REFUSING,
  },
  evidence:
    'Jina POST /embeddings, 2026-12-31. Every listed length came back as asked, base64 taken; a longer one is refused. The five tasks are taken and any other name is refused. A picture, a sound (wav, mp3), a video (mp4) and a mix of three each gave one vector; a PDF is refused in a list and taken as the whole input. 1,024 items were taken, 2,049 are refused, and so is a text over the limit unless truncate is on. late_chunking is taken and changes nothing (cosine 1.0), so pieces of documents are not listed.',
})

export const EMBEDDING_RECORDS: readonly EmbeddingRecord[] = [
  omni('jina-embeddings-v5.1-omni-small', ['1024', '512', '256', '128', '64', '32'], '32768'),
  omni('jina-embeddings-v5.1-omni-nano', ['768', '512', '256', '128', '64', '32'], '8192'),
  {
    ...headOf('jina-embeddings-v4'),
    embedding: {
      input: ['text', 'image'],
      dimensions: ['2048', '1024', '512', '256', '128'],
      purposes: {
        query: 'retrieval.query',
        document: 'retrieval.passage',
        similarity: 'text-matching',
        'code-query': 'code.query',
        'code-document': 'code.passage',
      },
      purposeField: 'task',
      forms: ['single'],
      space: 'jina-embeddings-v4',
      maxItems: '1024',
      maxItemTokens: '32768',
      overlong: 'refused',
      documents: 'one',
      media: PICTURES,
      fixed: REFUSING,
    },
    evidence:
      'Jina POST /embeddings, 2026-12-31. Every listed length came back as asked, base64 taken. The five tasks are taken and any other name is refused. A picture gave one vector. 1,025 short texts were taken; a text over 32,768 tokens is refused unless truncate is on. late_chunking moves the vectors of the pieces and counts them as one text.',
  },
  {
    ...headOf('jina-code-embeddings-1.5b'),
    embedding: {
      input: ['text'],
      dimensions: ['1536', '1024', '512', '256', '128'],
      purposes: {
        'code-query': 'nl2code.query',
        'code-document': 'nl2code.passage',
        'x-qa-query': 'qa.query',
        'x-qa-document': 'qa.passage',
        'x-code-to-code-query': 'code2code.query',
        'x-code-to-text-query': 'code2nl.query',
        'x-completion-query': 'code2completion.query',
      },
      purposeField: 'task',
      forms: ['single'],
      space: 'jina-code-embeddings-1.5b',
      maxItems: '128',
      maxItemTokens: '32767',
      overlong: 'refused',
      fixed: REFUSING,
    },
    evidence:
      'Jina POST /embeddings, 2026-12-31. Every listed length came back as asked, base64 taken. The seven listed tasks are taken. 128 short texts were taken, 256 failed upstream with no reason given; a text over 32,767 tokens is refused unless truncate is on.',
  },
  {
    ...headOf('jina-colbert-v2'),
    embedding: {
      input: ['text'],
      dimensions: ['128', '96', '64'],
      purposes: { query: 'query', document: 'document' },
      purposeField: 'input_type',
      forms: ['many'],
      space: 'jina-colbert-v2',
      maxItems: '1024',
      maxItemTokens: '280',
      overlong: 'cut',
    },
    evidence:
      'Jina POST /embeddings, 2026-12-31. Gives a list of vectors an item, about one a token, whatever is asked; base64 taken. Every listed length came back as asked. input_type takes query and document and refuses any other name. 1,025 short texts were taken. A long text was cut to some 280 tokens with nothing said, truncate or not. Slow: 5 to 19 seconds a call.',
  },
]

const reranker = (
  model: string,
  evidence: string,
  facts: Pick<RerankRecord['rerank'], 'input' | 'query' | 'maxDocumentTokens' | 'scores'> &
    Partial<RerankRecord['rerank']>,
): RerankRecord => ({
  ...headOf(model),
  rerank: { maxDocuments: '2048', overlong: 'cut', ...facts },
  evidence: `Jina POST /rerank, 2026-12-31. top_n and return_documents are taken. 2,100 documents are refused, for a limit of 2,048. ${evidence}`,
})

export const RERANK_RECORDS: readonly RerankRecord[] = [
  reranker(
    'jina-reranker-v3.5',
    'Scores of what does not fit are below zero (−0.13). A document of 20,000 tokens was cut to 8,192 with nothing said.',
    { input: ['text'], query: ['text'], maxDocumentTokens: '8192', scores: 'any' },
  ),
  reranker(
    'jina-reranker-m0',
    'A query that is a picture and documents that are pictures, texts or both at once are taken. A document of 20,000 tokens was cut to some 9,700 with nothing said.',
    {
      input: ['text', 'image'],
      query: ['text', 'image'],
      maxDocumentTokens: '9216',
      scores: 'zero-to-one',
      fuses: true,
      media: PICTURES,
    },
  ),
]
