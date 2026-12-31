import type { EmbeddingRecord } from '@omne-harness/pi-ai-transport/family-kit'

const MEGABYTE = 1024 * 1024
const PICTURES = {
  image: { mediaTypes: ['image/png', 'image/jpeg', 'image/webp'], maxBytes: 5 * MEGABYTE },
} as const
/** The words the gateway passes on to every upstream that tells a query from a document; `query` alone, one of them drops without a word. */
const ASYMMETRIC = { query: 'search_query', document: 'search_document' }

type Facts = Omit<EmbeddingRecord['embedding'], 'input' | 'purposes' | 'purposeField' | 'forms'> &
  Partial<Pick<EmbeddingRecord['embedding'], 'input' | 'purposes'>>

function record(model: string, evidence: string, facts: Facts): EmbeddingRecord {
  return {
    name: model,
    revision: '1',
    route: { provider: 'openrouter', model },
    status: 'current',
    embedding: {
      input: ['text'],
      purposes: {},
      purposeField: 'input_type',
      forms: ['single'],
      ...facts,
    },
    evidence: `OpenRouter POST /embeddings, 2026-12-31. ${evidence}`,
  }
}

const openAi = (model: string, dimensions: Facts['dimensions']) =>
  record(
    model,
    'Every listed length came back as asked, base64 taken. input_type changes nothing, so no purpose is listed. 2,049 items and a text over 8,192 tokens are refused.',
    { dimensions, space: model, maxItems: '2048', maxItemTokens: '8192', overlong: 'refused' },
  )

const cohere = (model: string) =>
  record(
    model,
    'Every listed length came back as asked. search_query moves the vector (cosine 0.54 to the default), search_document is the default; `query` alone is dropped in silence, and classification and clustering gave the vector of a document. 97 items are refused; 252,000 tokens were cut to 128,000 and billed, with nothing said. A picture alone and one beside a text each gave one vector. The two sizes answer in one space (cosine 0.96 for one text).',
    {
      input: ['text', 'image'],
      dimensions: ['2048', '1536', '1024', '512', '256'],
      purposes: ASYMMETRIC,
      space: 'cohere/embed-5',
      maxItems: '96',
      maxItemTokens: '128000',
      overlong: 'cut',
      fuses: true,
      media: PICTURES,
    },
  )

const voyage = (model: string, space: string, more: Partial<Facts> = {}) =>
  record(
    model,
    'Every listed length came back as asked. Both purposes move the vector (cosine 0.89 and 0.93 to none). 1,001 items are refused; a text of 74,000 tokens was cut to 32,000 and billed, with nothing said. The three sizes of voyage-4 answer in one space (cosine 0.94 for one text); code and multimodal stand apart.',
    {
      dimensions: ['1024', '2048', '512', '256'],
      purposes: ASYMMETRIC,
      space,
      maxItems: '1000',
      maxItemTokens: '32000',
      overlong: 'cut',
      ...more,
    },
  )

const qwen = (model: string, dimensions: Facts['dimensions']) =>
  record(
    model,
    'Every listed length came back as asked. input_type moves the vector no more than asking twice does (cosine 0.998), so no purpose is listed. 1,025 items are refused, and a text of 37,000 tokens finds no endpoint.',
    { dimensions, space: model, maxItems: '1024', maxItemTokens: '32768', overlong: 'refused' },
  )

const perplexity = (model: string, dimensions: Facts['dimensions']) =>
  record(
    model,
    'Nothing is answered without a purpose. Its vectors are not of unit length. Pieces of documents, as lists in the list, come back one vector a piece; only as documents. A picture goes alone in its item, only as a document, and never in a call that holds a text. 513 items and a text of 37,000 tokens are refused.',
    {
      input: ['text', 'image'],
      dimensions,
      purposes: ASYMMETRIC,
      needsPurpose: true,
      space: model,
      maxItems: '512',
      maxItemTokens: '32768',
      overlong: 'refused',
      documents: 'several',
      textApart: true,
      media: PICTURES,
    },
  )

export const EMBEDDING_RECORDS: readonly EmbeddingRecord[] = [
  openAi('openai/text-embedding-3-large', ['3072', '1024', '256']),
  openAi('openai/text-embedding-3-small', ['1536', '256']),
  record(
    'google/gemini-embedding-2',
    'Every listed length came back as asked. The four purposes each move the vector. A list of items gives one vector an item, several parts of an item one vector together; a picture, a sound (wav, mp3), a video (mp4) and a PDF of one page each gave one. 101 items are refused; a text of 25,000 tokens was billed whole and answered as one of 8,192 would be, with nothing said.',
    {
      input: ['text', 'image', 'voice', 'video'],
      fileTypes: ['application/pdf'],
      dimensions: ['3072', '1536', '768', '256', '128'],
      purposes: { ...ASYMMETRIC, classification: 'classification', clustering: 'clustering' },
      space: 'google/gemini-embedding-2',
      maxItems: '100',
      maxItemTokens: '8192',
      overlong: 'cut',
      fuses: true,
      media: {
        image: { mediaTypes: ['image/png', 'image/jpeg'], maxBytes: 5 * MEGABYTE },
        voice: { mediaTypes: ['audio/wav', 'audio/mpeg'], maxBytes: 10 * MEGABYTE },
        video: { mediaTypes: ['video/mp4'], maxBytes: 14 * MEGABYTE },
        file: { mediaTypes: ['application/pdf'], maxBytes: 10 * MEGABYTE },
      },
    },
  ),
  cohere('cohere/embed-5-pro'),
  cohere('cohere/embed-5-fast'),
  voyage('mongodb/voyage-4-large', 'mongodb/voyage-4'),
  voyage('mongodb/voyage-4', 'mongodb/voyage-4'),
  voyage('mongodb/voyage-4-lite', 'mongodb/voyage-4'),
  voyage('mongodb/voyage-code-4', 'mongodb/voyage-code-4'),
  voyage('mongodb/voyage-multimodal-3.5', 'mongodb/voyage-multimodal-3.5', {
    input: ['text', 'image'],
    dimensions: ['1024', '256'],
    fuses: true,
    media: PICTURES,
  }),
  qwen('qwen/qwen3-embedding-8b', ['4096', '2048', '1024', '256']),
  qwen('qwen/qwen3-embedding-4b', ['2560', '1024', '256']),
  perplexity('perplexity/pplx-embed-v2-context-9b', ['2048', '1024']),
  perplexity('perplexity/pplx-embed-v2-context-0.6b', ['1024', '512']),
  record(
    'nvidia/nemotron-3.5-embed-1b',
    'Every listed length came back as asked. Both purposes move the vector (cosine 0.22 and 0.25 to none). A picture alone and one beside a text each gave one vector. 1,025 items and a text of 166,500 characters are refused.',
    {
      input: ['text', 'image'],
      dimensions: ['2048', '1024', '512', '256'],
      purposes: ASYMMETRIC,
      space: 'nvidia/nemotron-3.5-embed-1b',
      maxItems: '1024',
      maxItemTokens: '32768',
      overlong: 'refused',
      fuses: true,
      media: PICTURES,
    },
  ),
  record(
    'baai/bge-m3',
    'Every listed length came back as asked. input_type changes nothing, so no purpose is listed. 1,025 items and a text over 8,192 tokens are refused.',
    {
      dimensions: ['1024', '512', '256'],
      space: 'baai/bge-m3',
      maxItems: '1024',
      maxItemTokens: '8192',
      overlong: 'refused',
    },
  ),
]
