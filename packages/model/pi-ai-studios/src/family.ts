import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  officialGenerationProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import {
  STUDIOS_IMAGES_OWNER,
  STUDIOS_IMAGES_RECORDS,
  STUDIOS_SPEECH_OWNER,
  STUDIOS_SPEECH_RECORDS,
  STUDIOS_VIDEOS_OWNER,
  STUDIOS_VIDEOS_RECORDS,
} from './records.ts'

/** The generation studios on the openrouter provider, one family per interface. */
export function createStudiosFamilies(): readonly PiFamily<PiGenerationBinding>[] {
  return [
    defineGenerationFamily({
      owner: STUDIOS_IMAGES_OWNER,
      endpoint: 'images',
      records: STUDIOS_IMAGES_RECORDS,
    }),
    defineGenerationFamily({
      owner: STUDIOS_VIDEOS_OWNER,
      endpoint: 'videos',
      records: STUDIOS_VIDEOS_RECORDS,
    }),
    defineGenerationFamily({
      owner: STUDIOS_SPEECH_OWNER,
      endpoint: 'speech',
      records: STUDIOS_SPEECH_RECORDS,
    }),
  ]
}

/** The official generation profiles of the studios' models. */
export function officialStudiosProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return [
    ...officialGenerationProfilesOf(STUDIOS_IMAGES_OWNER, STUDIOS_IMAGES_RECORDS, input),
    ...officialGenerationProfilesOf(STUDIOS_VIDEOS_OWNER, STUDIOS_VIDEOS_RECORDS, input),
    ...officialGenerationProfilesOf(STUDIOS_SPEECH_OWNER, STUDIOS_SPEECH_RECORDS, input),
  ]
}
