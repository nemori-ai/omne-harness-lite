import {
  generationInputOf,
  type Adoption,
  type ModelProfileDefinition,
} from '@omne-harness/model-contract'
import type { GenerationEndpoint } from '../config.ts'
import { bindGeneration } from '../images/binding.ts'
import type { GenerationRecordData } from '../images/record.ts'
import type { PiGenerationBinding } from '../family.ts'
import {
  defineFamily,
  recordAdoption,
  recordProvider,
  type PiFamily,
  type PiModelRecordHead,
} from '../family-table.ts'

/** A generation record: where it is served, what it makes, and the evidence of each fact. */
export type GenerationRecord = PiModelRecordHead &
  GenerationRecordData &
  Readonly<{ profile: Readonly<{ evidence: string }> }>

/** A family of generation records on one interface. A record is data: binding one holds no resource. */
/** How long a video upstream may take once the request left: twice the longest measured locally
 * (Seedance 2.5, 27 minutes on 2026-12-21), rounded up to an hour. Too short throws away a product
 * the upstream finishes and bills; too long only answers a hung upstream later. */
export const VIDEO_DEADLINE_MS = '3600000'

export function defineGenerationFamily(
  spec: Readonly<{
    owner: string
    endpoint: GenerationEndpoint
    records: readonly GenerationRecord[]
  }>,
): PiFamily<PiGenerationBinding> {
  const { owner, endpoint, records } = spec
  return defineFamily({
    owner,
    records,
    acquire: async (record, supplier) => ({
      ok: bindGeneration(owner, record, supplier, endpoint),
    }),
  })
}

/** The official profile of every current generation record: it takes words, and makes its one output. */
export function officialGenerationProfilesOf(
  owner: string,
  records: readonly GenerationRecord[],
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return records
    .filter(record => record.status === 'current')
    .map(record => ({
      kind: 'generation',
      suppliers: [
        {
          adoption: recordAdoption(owner, record),
          provider: recordProvider(record),
          model: record.route.model,
        },
      ],
      fallback: false,
      input: generationInputOf(record.generation.parameters),
      output: [record.generation.output],
      retryPolicy: input.retryPolicy,
      maxProducts: record.generation.maxProducts,
      parameters: record.generation.parameters,
      ...(record.generation.usage === undefined ? {} : { usageUnit: record.generation.usage.unit }),
      ...(record.generation.deadlineMs === undefined
        ? {}
        : { deadlineMs: record.generation.deadlineMs }),
    }))
}
