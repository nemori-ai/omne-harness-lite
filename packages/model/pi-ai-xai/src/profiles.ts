import type { ModelProfileDefinition, ReasoningEffortMapping } from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { XAI_OWNER } from './owner.ts'
import { XAI_RECORDS } from './records.ts'

// xAI lists low, medium, high and xhigh for Grok 4.6 and 4.7; the user levels take their namesakes.
const EFFORTS: ReasoningEffortMapping = {
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
}

export function effortMapping(): ReasoningEffortMapping {
  return EFFORTS
}

export function officialXaiProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(XAI_OWNER, XAI_RECORDS, input, effortMapping)
}
