import type { RerankRecord } from '@omne-harness/pi-ai-transport/family-kit'

function record(
  model: string,
  evidence: string,
  facts: Pick<RerankRecord['rerank'], 'maxDocuments' | 'maxDocumentTokens' | 'overlong'> &
    Partial<RerankRecord['rerank']>,
): RerankRecord {
  return {
    name: model,
    revision: '1',
    route: { provider: 'openrouter', model },
    status: 'current',
    rerank: { input: ['text'], query: ['text'], scores: 'zero-to-one', ...facts },
    evidence: `OpenRouter POST /rerank, 2026-12-31. Every document comes back beside its score, whatever is asked. ${evidence}`,
  }
}

const cohere = (model: string) =>
  record(
    model,
    'top_n is taken; other switches are dropped in silence. 2,000 documents were taken (10,000 are documented). A document of 37,000 tokens was cut to the window with nothing said. A picture is refused.',
    { maxDocuments: '2000', maxDocumentTokens: '32768', overlong: 'cut' },
  )

const voyage = (model: string) =>
  record(
    model,
    'top_n is taken; an `instruction` field is dropped, but instructions written before the query turned the order of an English and a French document round. 1,001 documents are refused. A document of 37,000 tokens was cut to 32,000 with nothing said.',
    { maxDocuments: '1000', maxDocumentTokens: '32000', overlong: 'cut', instructions: true },
  )

export const RERANK_RECORDS: readonly RerankRecord[] = [
  cohere('cohere/rerank-5-pro'),
  cohere('cohere/rerank-5-fast'),
  voyage('mongodb/rerank-3'),
  voyage('mongodb/rerank-3-lite'),
  record(
    'qwen/qwen3-reranker-8b',
    'top_n is taken. 1,001 documents were taken, each billed with some 75 tokens of its own prompt. Instructions written before the query changed nothing. A document of 37,000 tokens was read whole.',
    { maxDocuments: '1000', maxDocumentTokens: '40960', overlong: 'refused' },
  ),
]
