import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiEmbeddingBinding, PiFamily, PiRerankBinding } from '@omne-harness/pi-ai-transport'
import {
  defineEmbeddingFamily,
  defineRerankFamily,
  officialEmbeddingProfilesOf,
  officialRerankProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import { EMBEDDING_RECORDS, RERANK_RECORDS } from './records.ts'

export { EMBEDDING_RECORDS, RERANK_RECORDS } from './records.ts'
/** A family is of one interface, so each of the two has an owner of its own. */
export const EMBEDDING_OWNER = '@omne-harness/pi-ai-jina/embedding'
export const RERANK_OWNER = '@omne-harness/pi-ai-jina/rerank'

export const createJinaEmbeddingFamily = (): PiFamily<PiEmbeddingBinding> =>
  defineEmbeddingFamily({
    owner: EMBEDDING_OWNER,
    endpoint: 'embeddings-jina',
    records: EMBEDDING_RECORDS,
  })

export const createJinaRerankFamily = (): PiFamily<PiRerankBinding> =>
  defineRerankFamily({ owner: RERANK_OWNER, endpoint: 'rerank-jina', records: RERANK_RECORDS })

type Input = Readonly<{ retryPolicy: Adoption }>
export const officialJinaEmbeddingProfiles = (
  input: Input,
): readonly ModelProfileDefinition<'embedding'>[] =>
  officialEmbeddingProfilesOf(EMBEDDING_OWNER, EMBEDDING_RECORDS, input)

export const officialJinaRerankProfiles = (
  input: Input,
): readonly ModelProfileDefinition<'rerank'>[] =>
  officialRerankProfilesOf(RERANK_OWNER, RERANK_RECORDS, input)
