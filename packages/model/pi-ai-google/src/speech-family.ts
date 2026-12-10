import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  officialGenerationProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import { GOOGLE_SPEECH_OWNER, GOOGLE_SPEECH_RECORDS } from './speech.ts'

/** The speech family of Google: every record is served on the speech interface of the openrouter provider. */
export function createGoogleSpeechFamily(): PiFamily<PiGenerationBinding> {
  return defineGenerationFamily({
    owner: GOOGLE_SPEECH_OWNER,
    endpoint: 'speech',
    records: GOOGLE_SPEECH_RECORDS,
  })
}

/** The official generation profiles of the Google speech models. */
export function officialGoogleSpeechProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return officialGenerationProfilesOf(GOOGLE_SPEECH_OWNER, GOOGLE_SPEECH_RECORDS, input)
}
