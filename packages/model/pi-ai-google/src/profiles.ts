import type { ModelProfileDefinition, ReasoningEffort } from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { GOOGLE_BATCHES } from './batches.ts'
import { GOOGLE_OWNER } from './owner.ts'
import type { GoogleRecord } from './record.ts'
import { GOOGLE_RECORDS } from './records.ts'

// Gemini Helium, Gemini 4 Neon and Hydrogen take LOW to XHIGH; Argon and Carbon stop at HIGH.
const THREE: readonly ReasoningEffort[] = ['low', 'medium', 'high']
const FOUR: readonly ReasoningEffort[] = [...THREE, 'xhigh']

export function effortsOf(record: GoogleRecord): readonly ReasoningEffort[] {
  switch (record.name) {
    case 'google/gemini-helium':
    case 'google/gemini-4-neon':
    case 'google/gemini-4-hydrogen':
      return FOUR
    case 'google/gemini-4-argon':
    case 'google/gemini-4-carbon':
      return THREE
    default:
      return []
  }
}

export function officialGoogleProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(GOOGLE_OWNER, GOOGLE_RECORDS, input, effortsOf, GOOGLE_BATCHES)
}
