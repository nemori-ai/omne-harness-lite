import { judgeContentBlock, type ContentReference } from '@omne-harness/content-block'
import { judgeMediaType } from '@omne-harness/modality'
import type { GenerationParameterName, GenerationValueRule } from './profile.ts'
import type { Adoption } from './root.ts'

export const GENERATION_REPRESENTATION: Adoption = Object.freeze({
  owner: 'model-contract',
  name: 'generation-call',
  revision: '1',
  digest: '28ddeada0d871c3c55a3953653a803508d5976d59756db7fba9b08c64f47e84a',
})

/** The media a media parameter gives: one or more content references, in the order given. */
export type GenerationMedia = readonly [ContentReference, ...ContentReference[]]

/** One generation parameter a call gives: a name of the vocabulary and its value, as the profile declares it. */
export type GenerationParameter = Readonly<{
  name: GenerationParameterName
  value: string | boolean | GenerationMedia
}>

/** A content reference by the same rules a referring block holds its reference to; null when it is not one. */
export function generationReference(value: unknown): ContentReference | null {
  const visibility = { toHuman: false, toModel: true }
  const judged = judgeContentBlock({
    id: 'generation-input',
    visibility,
    kind: 'file',
    ref: value,
    transcript: null,
  })
  return 'ok' in judged && 'ref' in judged.ok ? judged.ok.ref : null
}

/** One or more content references, each by the rules of a referring block; null when any is not one. */
export function generationMediaOf(listed: readonly unknown[]): GenerationMedia | null {
  const references: ContentReference[] = []
  for (const each of listed) {
    const reference = generationReference(each)
    if (reference === null) return null
    references.push(reference)
  }
  const [first, ...rest] = references
  return first === undefined ? null : [first, ...rest]
}

/** The media one parameter gives, held to its rule: one reference or a list, each of the rule's modality, at most its count. */
export function judgeGenerationMedia(
  rule: Extract<GenerationValueRule, { kind: 'media' }>,
  given: unknown,
): Readonly<{ ok: GenerationMedia }> | Readonly<{ failure: 'value' | 'too-many' | 'modality' }> {
  const media = generationMediaOf(Array.isArray(given) ? given : [given])
  if (media === null) return { failure: 'value' }
  if (BigInt(media.length) > BigInt(rule.max)) return { failure: 'too-many' }
  const ofModality = (reference: ContentReference) => {
    const judged = judgeMediaType(reference.mediaType)
    return 'ok' in judged && judged.ok.modality === rule.modality
  }
  return media.every(ofModality) ? { ok: media } : { failure: 'modality' }
}
