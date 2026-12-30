import type { ModelProfileDefinition } from '@omne-harness/model-contract'
import type { GenerationGuides } from '@omne-harness/pi-ai-transport/family-kit'
import { officialAnthropicProfiles } from '@omne-harness/pi-ai-anthropic'
import { BYTEDANCE_GUIDES, officialBytedanceProfiles } from '@omne-harness/pi-ai-bytedance'
import { NO_RESEND_RETRY_POLICY } from '@omne-harness/model'
import {
  OPENAI_IMAGE_GUIDES,
  officialOpenAiDecisionsProfiles,
  officialOpenAiImagesProfiles,
  officialOpenAiLiveProfiles,
  officialOpenAiProfiles,
  type OfficialProfilesInput,
} from '@omne-harness/pi-ai-openai'
import { officialDeepSeekProfiles } from '@omne-harness/pi-ai-deepseek'
import { FAL_GUIDES, officialFalProfiles } from '@omne-harness/pi-ai-fal'
import {
  GOOGLE_GUIDES,
  officialGoogleProfiles,
  officialGoogleSongProfiles,
  officialGoogleSpeechProfiles,
  officialGoogleVideoProfiles,
} from '@omne-harness/pi-ai-google'
import { officialGlmProfiles } from '@omne-harness/pi-ai-glm'
import { officialJevProfiles } from '@omne-harness/pi-ai-jev'
import { officialJinaEmbeddingProfiles, officialJinaRerankProfiles } from '@omne-harness/pi-ai-jina'
import { officialKimiProfiles } from '@omne-harness/pi-ai-kimi'
import { officialXiaomiProfiles } from '@omne-harness/pi-ai-xiaomi'
import { officialMiniMaxProfiles } from '@omne-harness/pi-ai-minimax'
import {
  QWEN_GUIDES,
  officialQwenGenerationProfiles,
  officialQwenProfiles,
} from '@omne-harness/pi-ai-qwen'
import {
  officialRetrievalEmbeddingProfiles,
  officialRetrievalRerankProfiles,
} from '@omne-harness/pi-ai-retrieval'
import { STUDIOS_GUIDES, officialStudiosProfiles } from '@omne-harness/pi-ai-studios'
import { officialXaiProfiles } from '@omne-harness/pi-ai-xai'

/** How the generation models of every family are used, by route: apart from the profiles, whose bytes are the identity of a request. */
export const officialGuides: GenerationGuides = Object.freeze({
  ...OPENAI_IMAGE_GUIDES,
  ...FAL_GUIDES,
  ...GOOGLE_GUIDES,
  ...BYTEDANCE_GUIDES,
  ...QWEN_GUIDES,
  ...STUDIOS_GUIDES,
})

/** The profiles of every family this host installs: in release order; all but a chat asked once. */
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
    ...officialRetrievalEmbeddingProfiles(once),
    ...officialRetrievalRerankProfiles(once),
    ...officialJinaEmbeddingProfiles(once),
    ...officialJinaRerankProfiles(once),
  ]
}
