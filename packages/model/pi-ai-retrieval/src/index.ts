import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiEmbeddingBinding, PiFamily, PiRerankBinding } from '@omne-harness/pi-ai-transport'
import {
  defineEmbeddingFamily,
  defineRerankFamily,
  officialEmbeddingProfilesOf,
  officialRerankProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import { EMBEDDING_RECORDS } from './embedding-records.ts'
import { RERANK_RECORDS } from './rerank-records.ts'

export { EMBEDDING_RECORDS } from './embedding-records.ts'
export { RERANK_RECORDS } from './rerank-records.ts'
/** A family is of one interface, so each of the two has an owner of its own. */
export const EMBEDDING_OWNER = '@omne-harness/pi-ai-retrieval/embedding'
export const RERANK_OWNER = '@omne-harness/pi-ai-retrieval/rerank'

export const createRetrievalEmbeddingFamily = (): PiFamily<PiEmbeddingBinding> =>
  defineEmbeddingFamily({
    owner: EMBEDDING_OWNER,
    endpoint: 'embeddings',
    records: EMBEDDING_RECORDS,
  })

export const createRetrievalRerankFamily = (): PiFamily<PiRerankBinding> =>
  defineRerankFamily({ owner: RERANK_OWNER, endpoint: 'rerank', records: RERANK_RECORDS })

type Input = Readonly<{ retryPolicy: Adoption }>
export const officialRetrievalEmbeddingProfiles = (
  input: Input,
): readonly ModelProfileDefinition<'embedding'>[] =>
  officialEmbeddingProfilesOf(EMBEDDING_OWNER, EMBEDDING_RECORDS, input)

export const officialRetrievalRerankProfiles = (
  input: Input,
): readonly ModelProfileDefinition<'rerank'>[] =>
  officialRerankProfilesOf(RERANK_OWNER, RERANK_RECORDS, input)
