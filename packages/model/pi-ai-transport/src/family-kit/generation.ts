import {
  generationInputOf,
  type Adoption,
  type GenerationValueRule,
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

/** Twice the longest video measured locally (Seedance 2.5, 27 minutes), rounded up to an hour. */
export const VIDEO_DEADLINE_MS = '3600000'

const UNSTATED_TEXT_LENGTH = '65536'

export const wordsParameter = (
  name: 'prompt' | 'text' | 'negativePrompt' | 'lyrics' | `x-${string}`,
  required: boolean,
  maxLength: string = UNSTATED_TEXT_LENGTH,
) => ({ name, required, value: { kind: 'text', maxLength } }) as const

/** A seed whose upstream states no range: the integers every one of them is known to hold. */
export const SEED_PARAMETER = {
  name: 'seed',
  required: false,
  value: { kind: 'integer', min: '0', max: '2147483647' },
} as const

export const ownParameter = <V extends GenerationValueRule>(name: `x-${string}`, value: V) =>
  ({ name, required: false, value }) as const

export const speedParameter = (min: string, max: string) =>
  ownParameter('x-speed', { kind: 'decimal', min, max })

// Grown by a third in base64 they leave 220 KB of 32 MiB, the request ceiling of a deployment that says nothing, for the words.
const INLINE_BYTES = '25000000'

const inlineOf = ({ wire }: GenerationRecordData['generation']) =>
  Object.values(wire).some(field => field?.media !== undefined && field.media.delivery !== 'upload')
    ? { inlineBytes: INLINE_BYTES }
    : {}

export const notMeasured = (read: string, what: string, ...sources: readonly string[]): string =>
  `Not measured, read ${read} at ${sources.join(' and ')}: ${what}`

/** A family of generation records on one interface. A record is data: binding one holds no resource. */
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
      ...inlineOf(record.generation),
      ...(record.generation.rules === undefined ? {} : { rules: record.generation.rules }),
      ...(record.generation.usage === undefined ? {} : { usageUnit: record.generation.usage.unit }),
      ...(record.generation.deadlineMs === undefined
        ? {}
        : { deadlineMs: record.generation.deadlineMs }),
    }))
}
