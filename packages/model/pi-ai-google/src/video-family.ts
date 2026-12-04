import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  officialGenerationProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import { GOOGLE_OWNER } from './owner.ts'
import { GOOGLE_VIDEO_RECORDS } from './videos.ts'

/** The video family of Google: every record is served on the videos interface of the openrouter provider. */
export function createGoogleVideoFamily(): PiFamily<PiGenerationBinding> {
  return defineGenerationFamily({
    owner: GOOGLE_OWNER,
    endpoint: 'videos',
    records: GOOGLE_VIDEO_RECORDS,
  })
}

/** The official generation profiles of the Google video models. */
export function officialGoogleVideoProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return officialGenerationProfilesOf(GOOGLE_OWNER, GOOGLE_VIDEO_RECORDS, input)
}
