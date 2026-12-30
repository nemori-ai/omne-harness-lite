import type { ModelProfileDefinition, ReasoningEffort } from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { KIMI_OWNER } from './owner.ts'
import type { KimiRecord } from './record.ts'
import { KIMI_RECORDS } from './records.ts'

export function effortsOf(record: KimiRecord): readonly ReasoningEffort[] {
  switch (record.name) {
    case 'moonshotai/kimi-k3.2-flash':
      return ['low', 'medium', 'high', 'xhigh', 'max']
    case 'moonshotai/kimi-k3.1-pro':
    case 'moonshotai/kimi-k3':
      return ['low', 'high', 'max']
    default:
      return []
  }
}

export function officialKimiProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(KIMI_OWNER, KIMI_RECORDS, input, effortsOf)
}
