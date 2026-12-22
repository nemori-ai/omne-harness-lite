import {
  REASONING_EFFORTS,
  type ModelProfileDefinition,
  type ReasoningEffort,
} from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { MINIMAX_OWNER } from './owner.ts'
import { MINIMAX_RECORDS } from './records.ts'

const EFFORTS: readonly ReasoningEffort[] = REASONING_EFFORTS

export function effortsOf(): readonly ReasoningEffort[] {
  return EFFORTS
}

export function officialMiniMaxProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(MINIMAX_OWNER, MINIMAX_RECORDS, input, effortsOf)
}
