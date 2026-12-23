import type { ModelProfileDefinition, ReasoningEffort } from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { XIAOMI_OWNER } from './owner.ts'
import { XIAOMI_RECORDS } from './records.ts'

// MiMo V2.6 accepts low, medium, high and xhigh; the four user levels take their namesakes.
const EFFORTS: readonly ReasoningEffort[] = ['low', 'medium', 'high', 'xhigh']

export function effortsOf(): readonly ReasoningEffort[] {
  return EFFORTS
}

export function officialXiaomiProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(XIAOMI_OWNER, XIAOMI_RECORDS, input, effortsOf)
}
