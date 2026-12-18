import type { ModelProfileDefinition } from '@omne-harness/model-contract'
import { officialAnthropicProfiles } from '@omne-harness/pi-ai-anthropic'
import { officialBytedanceProfiles } from '@omne-harness/pi-ai-bytedance'
import { NO_RESEND_RETRY_POLICY } from '@omne-harness/model'
import {
  officialOpenAiDecisionsProfiles,
  officialOpenAiImagesProfiles,
  officialOpenAiLiveProfiles,
  officialOpenAiProfiles,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-openai'
import { officialDeepSeekProfiles } from '@omne-harness/pi-ai-deepseek'
import { officialFalProfiles } from '@omne-harness/pi-ai-fal'
import {
  officialGoogleProfiles,
  officialGoogleSongProfiles,
  officialGoogleSpeechProfiles,
  officialGoogleVideoProfiles,
} from '@omne-harness/pi-ai-google'
import { officialGlmProfiles } from '@omne-harness/pi-ai-glm'
import { officialJevProfiles } from '@omne-harness/pi-ai-jev'
import { officialKimiProfiles } from '@omne-harness/pi-ai-kimi'
import { officialXiaomiProfiles } from '@omne-harness/pi-ai-xiaomi'
import { officialMiniMaxProfiles } from '@omne-harness/pi-ai-minimax'
import { officialQwenGenerationProfiles, officialQwenProfiles } from '@omne-harness/pi-ai-qwen'
import { officialStudiosProfiles } from '@omne-harness/pi-ai-studios'
import { officialXaiProfiles } from '@omne-harness/pi-ai-xai'

/** The profiles of every family this host installs: in release order; a decision, a live session or a generation asked once. */
export function officialProfiles(input: OfficialProfilesInput): readonly ModelProfileDefinition[] {
  const once = { retryPolicy: NO_RESEND_RETRY_POLICY }
  return [
    ...officialOpenAiProfiles(input),
    ...officialAnthropicProfiles(input),
    ...officialQwenProfiles(input),
    ...officialKimiProfiles(input),
    ...officialDeepSeekProfiles(input),
    ...officialGlmProfiles(input),
    ...officialMiniMaxProfiles(input),
    ...officialXiaomiProfiles(input),
    ...officialGoogleProfiles(input),
    ...officialXaiProfiles(input),
    ...officialOpenAiDecisionsProfiles(once),
    ...officialJevProfiles(once),
    ...officialOpenAiLiveProfiles(once),
    ...officialOpenAiImagesProfiles(once),
    ...officialFalProfiles(once),
    ...officialGoogleVideoProfiles(once),
    ...officialGoogleSpeechProfiles(once),
    ...officialGoogleSongProfiles(once),
    ...officialBytedanceProfiles(once),
    ...officialQwenGenerationProfiles(once),
    ...officialStudiosProfiles(once),
  ]
}
