import type {
  Adoption,
  EmbeddingPurpose,
  ModelProfileDefinition,
} from '@omne-harness/model-contract'
import type { EmbeddingEndpoint, RerankEndpoint } from '../config.ts'
import type { PiEmbeddingBinding, PiRerankBinding } from '../family.ts'
import {
  defineFamily,
  recordAdoption,
  recordProvider,
  type PiFamily,
  type PiModelRecordHead,
} from '../family-table.ts'
import {
  bindEmbedding,
  bindRerank,
  type EmbeddingRecordData,
  type RerankRecordData,
} from '../reading/binding.ts'

/** A record of a model that reads items: where it is served, what it takes, and the evidence of each fact. */
export type EmbeddingRecord = PiModelRecordHead &
  EmbeddingRecordData &
  Readonly<{ evidence: string }>
export type RerankRecord = PiModelRecordHead & RerankRecordData & Readonly<{ evidence: string }>

export function defineEmbeddingFamily(
  spec: Readonly<{
    owner: string
    endpoint: EmbeddingEndpoint
    records: readonly EmbeddingRecord[]
  }>,
): PiFamily<PiEmbeddingBinding> {
  const { owner, endpoint, records } = spec
  return defineFamily({
    owner,
    records,
    acquire: async (record, supplier) => ({ ok: bindEmbedding(owner, record, supplier, endpoint) }),
  })
}

export function defineRerankFamily(
  spec: Readonly<{ owner: string; endpoint: RerankEndpoint; records: readonly RerankRecord[] }>,
): PiFamily<PiRerankBinding> {
  const { owner, endpoint, records } = spec
  return defineFamily({
    owner,
    records,
    acquire: async (record, supplier) => ({ ok: bindRerank(owner, record, supplier, endpoint) }),
  })
}

const commonOf = (owner: string, record: PiModelRecordHead, retryPolicy: Adoption) => ({
  suppliers: [
    {
      adoption: recordAdoption(owner, record),
      provider: recordProvider(record),
      model: record.route.model,
    },
  ] as const,
  fallback: false,
  retryPolicy,
})

const isPurpose = (name: string): name is EmbeddingPurpose => name.length > 0

export function officialEmbeddingProfilesOf(
  owner: string,
  records: readonly EmbeddingRecord[],
  { retryPolicy }: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'embedding'>[] {
  return records
    .filter(record => record.status === 'current')
    .map(record => {
      const {
        purposes,
        purposeField: _field,
        media: _media,
        fixed: _fixed,
        ...facts
      } = record.embedding
      return {
        kind: 'embedding',
        ...commonOf(owner, record, retryPolicy),
        ...facts,
        purposes: Object.keys(purposes).filter(isPurpose),
      }
    })
}

export function officialRerankProfilesOf(
  owner: string,
  records: readonly RerankRecord[],
  { retryPolicy }: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'rerank'>[] {
  return records
    .filter(record => record.status === 'current')
    .map(record => {
      const { media: _media, fixed: _fixed, ...facts } = record.rerank
      return { kind: 'rerank', ...commonOf(owner, record, retryPolicy), ...facts }
    })
}
