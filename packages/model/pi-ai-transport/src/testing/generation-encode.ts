import type { ContentReference } from '@omne-harness/content-block'
import type {
  GenerationParameter,
  GenerationParameterDeclaration,
  GenerationParameterName,
} from '@omne-harness/model-contract'
import { isBindingOf, type PiGenerationBinding, type PiMaterializedMedia } from '../family.ts'
import { composeFamilies, familyRecords, recordProvider, type PiFamily } from '../family-table.ts'
import { generationCodec } from '../images/binding.ts'
import { writeJsonText, type JsonLimits } from '@omne-harness/json-text'

/** Prompts in more than one script: a generation is encoded whatever the words it is given. */
export const GENERATION_PROMPTS: readonly string[] = [
  'a red bicycle - wide shot',
  '红色自行车 — 全景，Café crème 🎬',
]

export type GenerationEncodeCase = Readonly<{
  /** The JSON budget the deployment reads bodies with. */
  json: JsonLimits
  mediaBytes: readonly number[]
}>

type Bound = Readonly<{ label: string; binding: PiGenerationBinding }>

async function boundOf(family: PiFamily): Promise<readonly (Bound | string)[]> {
  const contributions = composeFamilies([family])
  const bound: (Bound | string)[] = []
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
      bound.push(`${label}: acquire failed: ${JSON.stringify(acquired.failure)}`)
      continue
    }
    const binding = acquired.ok
    await binding.release()
    if (isBindingOf(binding, 'generation')) bound.push({ label, binding })
  }
  return bound
}

const PRODUCT_BYTES = 20_971_520
const encodedOf = (binding: PiGenerationBinding, given: Given, json: JsonLimits) =>
  generationCodec(
    binding,
    given.parameters,
    { maxProductBytes: PRODUCT_BYTES, json },
    900_000,
  ).encode(given.media, [])

/** Every record of the family, given each prompt and media of each size its parameters allow,
 * is encoded: what a generation may be given, its own transport never refuses before it is sent. */
export async function generationEncodeProblems(
  family: PiFamily,
  cases: GenerationEncodeCase,
): Promise<readonly string[]> {
  const problems: string[] = []
  for (const bound of await boundOf(family)) {
    if (typeof bound === 'string') {
      problems.push(bound)
      continue
    }
    for (const prompt of GENERATION_PROMPTS)
      for (const size of cases.mediaBytes) {
        const encoded = encodedOf(bound.binding, givenOf(bound.binding, prompt, size), cases.json)
        if ('failure' in encoded)
          problems.push(
            `${bound.label}: prompt ${JSON.stringify(prompt)} with media of ${size} bytes: ${JSON.stringify(encoded.failure)}`,
          )
      }
  }
  return problems
}

const BODY_LIMITS: JsonLimits = {
  maxBytes: 1_048_576,
  maxDepth: 32,
  maxItems: 4096,
  maxMembers: 1024,
  maxStringLength: 1_048_576,
  maxNumberLength: 64,
}

/** The body one model is sent: each plain value as given, and a media parameter as many media of three bytes as its number says. */
export async function generationBody(
  family: PiFamily,
  model: string,
  given: Readonly<Partial<Record<GenerationParameterName, string | boolean | number>>>,
): Promise<unknown> {
  const found = (await boundOf(family)).find(
    each => typeof each !== 'string' && each.binding.supplier.model === model,
  )
  if (found === undefined || typeof found === 'string') throw new Error(`no binding of ${model}`)
  const { binding } = found
  const parameters: GenerationParameter[] = []
  const media: PiMaterializedMedia[] = []
  for (const declaration of binding.parameters) {
    const value = given[declaration.name]
    if (value === undefined) continue
    if (declaration.value.kind !== 'media') {
      parameters.push({
        name: declaration.name,
        value: typeof value === 'number' ? String(value) : value,
      })
      continue
    }
    const [first, ...rest] = Array.from({ length: Number(value) }, (_, index) =>
      mediumOf(binding, declaration.name, 3, media, String(index)),
    ).filter(reference => reference !== null)
    if (first !== undefined) parameters.push({ name: declaration.name, value: [first, ...rest] })
  }
  const encoded = encodedOf(binding, { parameters, media }, BODY_LIMITS)
  if ('failure' in encoded) throw new Error(JSON.stringify(encoded.failure))
  return JSON.parse(writeJsonText(encoded.ok.body))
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
    case 'decimal':
      return rule.min
    case 'pairs':
      return 'one = other'
    case 'choice':
      return rule.values[0]
    case 'switch':
      return true
    case 'media': {
      const bytes = Math.min(size, Number(rule.maxBytes))
      const reference = mediumOf(binding, name, bytes, media)
      return reference === null ? null : [reference]
    }
  }
}

function mediumOf(
  binding: PiGenerationBinding,
  name: GenerationParameterName,
  bytes: number,
  media: PiMaterializedMedia[],
  mark = String(bytes),
): ContentReference | null {
  const rule = binding.parameters.find(each => each.name === name)?.value
  if (rule?.kind !== 'media' || binding.wire[name]?.media === undefined) return null
  const [mediaType] = rule.mediaTypes
  const reference: ContentReference = {
    storage: 'local',
    key: `${name}-${mark}`,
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
  return reference
}
