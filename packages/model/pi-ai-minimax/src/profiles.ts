import type { ModelProfileDefinition, ReasoningEffortMapping } from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { MINIMAX_OWNER } from './owner.ts'
import { MINIMAX_RECORDS } from './records.ts'

// MiniMax names five native levels, low to max; the four user levels take their namesakes.
const EFFORTS: ReasoningEffortMapping = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
}

export function effortMapping(): ReasoningEffortMapping {
  return EFFORTS
}

export function officialMiniMaxProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(MINIMAX_OWNER, MINIMAX_RECORDS, input, effortMapping)
}
