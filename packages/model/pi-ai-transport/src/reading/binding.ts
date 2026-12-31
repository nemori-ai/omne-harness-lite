import type {
  EmbeddingProfile,
  EmbeddingPurpose,
  RerankProfile,
  Supplier,
} from '@omne-harness/model-contract'
import type { EmbeddingEndpoint, RerankEndpoint } from '../config.ts'
import type { PiEmbeddingBinding, PiRerankBinding } from '../family.ts'
import { recordAdoption, type PiModelRecordHead } from '../family-table.ts'

export type ReadingMedium = 'image' | 'voice' | 'video' | 'file'
/** What is sent of each kind of media: the types the upstream takes, and the most bytes of one. */
export type ReadingMedia = Readonly<
  Partial<
    Record<
      ReadingMedium,
      Readonly<{ mediaTypes: readonly [string, ...string[]]; maxBytes: number }>
    >
  >
>

/** What an embedding record states beside its head: its facts, and the words the upstream has for them. */
export type EmbeddingRecordData = Readonly<{
  embedding: Omit<EmbeddingProfile, 'kind' | 'purposes'> &
    Readonly<{
      purposes: Readonly<Partial<Record<EmbeddingPurpose, string>>>
      purposeField: string
      media?: ReadingMedia
      /** Written with every request, as the switch that makes it refuse what is too long. */
      fixed?: Readonly<Record<string, string | boolean>>
    }>
}>
export type RerankRecordData = Readonly<{
  rerank: Omit<RerankProfile, 'kind'> &
    Readonly<{ media?: ReadingMedia; fixed?: Readonly<Record<string, string | boolean>> }>
}>

export function bindEmbedding(
  owner: string,
  record: PiModelRecordHead & EmbeddingRecordData,
  supplier: Supplier,
  endpoint: EmbeddingEndpoint,
): PiEmbeddingBinding {
  const {
    dimensions,
    forms,
    space,
    purposes,
    purposeField,
    media = {},
    fixed = {},
  } = record.embedding
  return Object.freeze({
    supplier,
    adoption: recordAdoption(owner, record),
    endpoint,
    dimensions,
    forms,
    space,
    purposes,
    purposeField,
    media,
    fixed,
    release: async () => {},
  })
}

export function bindRerank(
  owner: string,
  record: PiModelRecordHead & RerankRecordData,
  supplier: Supplier,
  endpoint: RerankEndpoint,
): PiRerankBinding {
  const { media = {}, fixed = {} } = record.rerank
  return Object.freeze({
    supplier,
    adoption: recordAdoption(owner, record),
    endpoint,
    media,
    fixed,
    release: async () => {},
  })
}
