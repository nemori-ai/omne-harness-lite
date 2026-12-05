import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  officialGenerationProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import {
  BYTEDANCE_IMAGES_OWNER,
  BYTEDANCE_IMAGES_RECORDS,
  BYTEDANCE_SPEECH_OWNER,
  BYTEDANCE_SPEECH_RECORDS,
  BYTEDANCE_VIDEOS_OWNER,
  BYTEDANCE_VIDEOS_RECORDS,
} from './records.ts'

/** The ByteDance families, one per interface of the openrouter provider they are served on. */
export function createBytedanceFamilies(): readonly PiFamily<PiGenerationBinding>[] {
  return [
    defineGenerationFamily({
      owner: BYTEDANCE_IMAGES_OWNER,
      endpoint: 'images',
      records: BYTEDANCE_IMAGES_RECORDS,
    }),
    defineGenerationFamily({
      owner: BYTEDANCE_VIDEOS_OWNER,
      endpoint: 'videos',
      records: BYTEDANCE_VIDEOS_RECORDS,
    }),
    defineGenerationFamily({
      owner: BYTEDANCE_SPEECH_OWNER,
      endpoint: 'speech',
      records: BYTEDANCE_SPEECH_RECORDS,
    }),
  ]
}

/** The official generation profiles of the ByteDance models. */
export function officialBytedanceProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return [
    ...officialGenerationProfilesOf(BYTEDANCE_IMAGES_OWNER, BYTEDANCE_IMAGES_RECORDS, input),
    ...officialGenerationProfilesOf(BYTEDANCE_VIDEOS_OWNER, BYTEDANCE_VIDEOS_RECORDS, input),
    ...officialGenerationProfilesOf(BYTEDANCE_SPEECH_OWNER, BYTEDANCE_SPEECH_RECORDS, input),
  ]
}
