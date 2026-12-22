import type { ContentReference } from '@omne-harness/content-block'
import type {
  GenerationParameter,
  GenerationParameterDeclaration,
} from '@omne-harness/model-contract'
import { isBindingOf, type PiGenerationBinding, type PiMaterializedMedia } from '../family.ts'
import { composeFamilies, familyRecords, recordProvider, type PiFamily } from '../family-table.ts'
import { generationCodec } from '../images/binding.ts'
import type { JsonLimits } from '@omne-harness/json-text'

/** Prompts in more than one script: a generation is encoded whatever the words it is given. */
export const GENERATION_PROMPTS: readonly string[] = [
  'a red bicycle - wide shot',
  '红色自行车 — 全景，Café crème 🎬',
]

export type GenerationEncodeCase = Readonly<{
  /** The JSON budget the deployment reads bodies with. */
  json: JsonLimits
  /** Sizes of each medium a case gives, each capped at what its parameter declares. */
  mediaBytes: readonly number[]
}>

/** Every record of the family, given each prompt and media of each size its parameters allow,
 * is encoded: what a generation may be given, its own transport never refuses before it is sent. */
export async function generationEncodeProblems(
  family: PiFamily,
  cases: GenerationEncodeCase,
): Promise<readonly string[]> {
  const contributions = composeFamilies([family])
  const problems: string[] = []
  for (const { adoption, record } of familyRecords(family)) {
    const label = `${record.name}/${record.revision}`
    const acquired = await contributions.acquire(
      {
        adoption,
        provider: recordProvider(record),
        model: record.route.model,
        credential: { layer: 'official' },
      },
      new AbortController().signal,
    )
    if (!('ok' in acquired)) {
      problems.push(`${label}: acquire failed: ${JSON.stringify(acquired.failure)}`)
      continue
    }
    const binding = acquired.ok
    try {
      if (!isBindingOf(binding, 'generation')) continue
      for (const prompt of GENERATION_PROMPTS)
        for (const size of cases.mediaBytes) {
          const given = givenOf(binding, prompt, size)
          const encoded = generationCodec(
            binding,
            given.parameters,
            { maxProductBytes: 20_971_520, json: cases.json },
            900_000,
          ).encode(given.media, [])
          if ('failure' in encoded)
            problems.push(
              `${label}: prompt ${JSON.stringify(prompt)} with media of ${size} bytes: ${JSON.stringify(encoded.failure)}`,
            )
        }
    } finally {
      await binding.release()
    }
  }
  return problems
}

type Given = Readonly<{
  parameters: readonly GenerationParameter[]
  media: readonly PiMaterializedMedia[]
}>

/** One value of every declared parameter: text is the prompt, media one medium of the size. */
function givenOf(binding: PiGenerationBinding, prompt: string, size: number): Given {
  const parameters: GenerationParameter[] = []
  const media: PiMaterializedMedia[] = []
  for (const declaration of binding.parameters) {
    const value = valueOf(declaration, binding, prompt, size, media)
    if (value !== null) parameters.push({ name: declaration.name, value })
  }
  return { parameters, media }
}

function valueOf(
  { name, value: rule }: GenerationParameterDeclaration,
  binding: PiGenerationBinding,
  prompt: string,
  size: number,
  media: PiMaterializedMedia[],
): GenerationParameter['value'] | null {
  switch (rule.kind) {
    case 'text':
      return prompt.slice(0, Number(rule.maxLength))
    case 'integer':
      return rule.min
    case 'choice':
      return rule.values[0]
    case 'switch':
      return true
    case 'media': {
      const mediaType = binding.wire[name]?.media?.mediaTypes[0]
      if (mediaType === undefined) return null
      const bytes = Math.min(size, Number(rule.maxBytes))
      const reference: ContentReference = {
        storage: 'local',
        key: `${name}-${bytes}`,
        mediaType,
        bytes: String(bytes),
        digest: `sha256:${'a'.repeat(64)}`,
      }
      media.push({
        reference,
        mime: mediaType,
        bytes: new Uint8Array(bytes),
        measurement: { reference, bytes: String(bytes), mediaType, kind: 'file' },
      })
      return [reference]
    }
  }
}
