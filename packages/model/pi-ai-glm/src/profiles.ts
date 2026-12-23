import type { ModelProfileDefinition, ReasoningEffort } from '@omne-harness/model-contract'
import {
  officialProfilesOf,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-transport/family-kit'
import { GLM_OWNER } from './owner.ts'
import type { GlmRecord } from './record.ts'
import { GLM_RECORDS } from './records.ts'

export function effortsOf(record: GlmRecord): readonly ReasoningEffort[] {
  switch (record.name) {
    case 'z-ai/glm-5.3':
    case 'z-ai/glm-5.3-prime':
    case 'z-ai/glm-5.3-flash':
    case 'z-ai/glm-5.3-flashx':
    case 'z-ai/glm-5.3-flashx-legal':
      return ['low', 'high', 'max']
    case 'z-ai/glm-5.2':
      return ['high', 'xhigh']
    default:
      return []
  }
}

export function officialGlmProfiles(
  input: OfficialProfilesInput,
): readonly ModelProfileDefinition<'llm'>[] {
  return officialProfilesOf(GLM_OWNER, GLM_RECORDS, input, effortsOf)
}
