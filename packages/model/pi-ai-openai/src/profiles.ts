import {
  REASONING_EFFORTS,
  type ModelProfileDefinition,
  type ReasoningEffort,
} from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { OPENAI_BATCHES } from './batches.ts'
import { OPENAI_OWNER } from './owner.ts'
import type { OpenAiRecord } from './record.ts'
import { OPENAI_RECORDS } from './records.ts'

export function effortsOf(record: OpenAiRecord): readonly ReasoningEffort[] {
  switch (record.name) {
    case 'openai/gpt-6.3-astra':
    case 'gpt-6.3-astra':
    case 'openai/gpt-6.2-astra':
    case 'openai/gpt-6.2-sol':
    case 'openai/gpt-6.1-sol':
    case 'openai/gpt-6.1-terra':
    case 'openai/gpt-6-luna':
    case 'gpt-6-luna':
    case 'openai/gpt-5.6-terra':
    case 'openai/gpt-5.6-luna':
    case 'openai/gpt-6-astra-pro':
    case 'openai/gpt-6-sol-pro':
    case 'openai/gpt-6-luna-pro':
    case 'openai/gpt-6.2-astra-pro':
    case 'openai/gpt-6.2-sol-pro':
    case 'openai/gpt-6.1-terra-pro':
    case 'openai/gpt-5.6-terra-pro':
    case 'openai/gpt-5.6-luna-pro':
      return REASONING_EFFORTS
    default:
      return []
  }
}

export function officialOpenAiProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(OPENAI_OWNER, OPENAI_RECORDS, input, effortsOf, OPENAI_BATCHES)
}
