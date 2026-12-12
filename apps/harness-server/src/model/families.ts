import { anthropicTokenizerResources, createAnthropicFamily } from '@omne-harness/pi-ai-anthropic'
import { createBytedanceFamilies } from '@omne-harness/pi-ai-bytedance'
import {
  createOpenAiDecisionsFamily,
  createOpenAiDirectDecisionsFamily,
  createOpenAiFamily,
  createOpenAiImagesFamily,
  createOpenAiLiveFamily,
  openAiTokenizerResources,
} from '@omne-harness/pi-ai-openai'
import { createDeepSeekFamily } from '@omne-harness/pi-ai-deepseek'
import { createFalFamily } from '@omne-harness/pi-ai-fal'
import {
  createGoogleFamily,
  createGoogleSpeechFamily,
  createGoogleVideoFamily,
} from '@omne-harness/pi-ai-google'
import { createGlmFamily } from '@omne-harness/pi-ai-glm'
import { createJevFamily } from '@omne-harness/pi-ai-jev'
import { createKimiFamily } from '@omne-harness/pi-ai-kimi'
import { createMiniMaxFamily } from '@omne-harness/pi-ai-minimax'
import { createQwenFamily } from '@omne-harness/pi-ai-qwen'
import { createXaiFamily } from '@omne-harness/pi-ai-xai'
import { VIDEO } from '@omne-harness/media-tools'
import { composeFamilies, type PiFamilyBinding } from '@omne-harness/pi-ai-transport'
import type { TiktokenExecutor } from '@omne-harness/tokenizer-tiktoken'
import type { ModelRequestPreparationConfig } from '../rows/model-request-preparation/config.ts'

/** The official families of the release, each with its own operator limits and margin.
 * The OpenAI family supplies the shared o200k vocabulary. */
export function releaseFamilies(
  config: Pick<
    ModelRequestPreparationConfig,
    'openai' | 'anthropic' | 'qwen' | 'kimi' | 'deepseek' | 'glm' | 'minimax' | 'google' | 'xai'
  >,
  executor: Pick<TiktokenExecutor, 'acquire'>,
): ReturnType<typeof composeFamilies> {
  return composeFamilies<PiFamilyBinding>([
    createOpenAiFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.openai,
      videoReader: VIDEO,
    }),
    createAnthropicFamily({
      tokenizer: anthropicTokenizerResources(),
      executor,
      ...config.anthropic,
    }),
    createQwenFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.qwen }),
    createKimiFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.kimi }),
    createDeepSeekFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.deepseek }),
    createGlmFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.glm }),
    createMiniMaxFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.minimax }),
    createGoogleFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.google }),
    createXaiFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.xai }),
    createOpenAiDecisionsFamily(),
    createOpenAiDirectDecisionsFamily(),
    createJevFamily(),
    createOpenAiLiveFamily(),
    createOpenAiImagesFamily(),
    createFalFamily(),
    createGoogleVideoFamily(),
    createGoogleSpeechFamily(),
    ...createBytedanceFamilies(),
  ])
}
