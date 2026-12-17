import type { Adoption, ModelProfileDefinition } from '@omne-harness/model-contract'
import type { PiFamily, PiGenerationBinding } from '@omne-harness/pi-ai-transport'
import {
  defineGenerationFamily,
  officialGenerationProfilesOf,
} from '@omne-harness/pi-ai-transport/family-kit'
import { GOOGLE_SONG_OWNER, GOOGLE_SONG_RECORDS } from './songs.ts'

/** The song family of Google: every record is served on the completions-media interface of the openrouter provider. */
export function createGoogleSongFamily(): PiFamily<PiGenerationBinding> {
  return defineGenerationFamily({
    owner: GOOGLE_SONG_OWNER,
    endpoint: 'completions-media',
    records: GOOGLE_SONG_RECORDS,
  })
}

/** The official generation profiles of the Google song models. */
export function officialGoogleSongProfiles(
  input: Readonly<{ retryPolicy: Adoption }>,
): readonly ModelProfileDefinition<'generation'>[] {
  return officialGenerationProfilesOf(GOOGLE_SONG_OWNER, GOOGLE_SONG_RECORDS, input)
}
