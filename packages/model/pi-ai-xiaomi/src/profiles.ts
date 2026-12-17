import type { ModelProfileDefinition, ReasoningEffortMapping } from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { XIAOMI_OWNER } from './owner.ts'
import { XIAOMI_RECORDS } from './records.ts'

// MiMo V2.6 accepts low, medium, high and xhigh; the four user levels take their namesakes.
const EFFORTS: ReasoningEffortMapping = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
}

export function effortMapping(): ReasoningEffortMapping {
  return EFFORTS
}

export function officialXiaomiProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(XIAOMI_OWNER, XIAOMI_RECORDS, input, effortMapping)
}
