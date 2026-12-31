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
  createGoogleSongFamily,
  createGoogleSpeechFamily,
  createGoogleVideoFamily,
} from '@omne-harness/pi-ai-google'
import { createGlmFamily } from '@omne-harness/pi-ai-glm'
import { createJevFamily } from '@omne-harness/pi-ai-jev'
import { createJinaEmbeddingFamily, createJinaRerankFamily } from '@omne-harness/pi-ai-jina'
import { createKimiFamily } from '@omne-harness/pi-ai-kimi'
import { createXiaomiFamily } from '@omne-harness/pi-ai-xiaomi'
import { createMiniMaxFamily } from '@omne-harness/pi-ai-minimax'
import { createQwenFamily, createQwenGenerationFamilies } from '@omne-harness/pi-ai-qwen'
import {
  createRetrievalEmbeddingFamily,
  createRetrievalRerankFamily,
} from '@omne-harness/pi-ai-retrieval'
import { createStudiosFamilies } from '@omne-harness/pi-ai-studios'
import { createXaiFamily } from '@omne-harness/pi-ai-xai'
import type { MediaReaderBinding } from '@omne-harness/model-contract'
import {
  composeFamilies,
  type PiFamily,
  type PiFamilyBinding,
  type PiGenerationBinding,
} from '@omne-harness/pi-ai-transport'
import type { TiktokenExecutor } from '@omne-harness/tokenizer-tiktoken'
import type { ModelRequestPreparationConfig } from '../rows/model-request-preparation/config.ts'

/** The command every family names for reading a medium: Files open, by content reference. */
export const MEDIA_READER: MediaReaderBinding = { tool: 'Files', command: 'open' }

/** The official families of the release, each with its own operator limits and margin.
 * The OpenAI family supplies the shared o200k vocabulary. */
export function releaseFamilies(
  config: Pick<
    ModelRequestPreparationConfig,
    | 'openai'
    | 'anthropic'
    | 'qwen'
    | 'kimi'
    | 'deepseek'
    | 'glm'
    | 'minimax'
    | 'xiaomi'
    | 'google'
    | 'xai'
  >,
  executor: Pick<TiktokenExecutor, 'acquire'>,
): ReturnType<typeof composeFamilies> {
  const reading = { reader: MEDIA_READER }
  return composeFamilies<PiFamilyBinding>([
    createOpenAiFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.openai,
      ...reading,
    }),
    createAnthropicFamily({
      tokenizer: anthropicTokenizerResources(),
      executor,
      ...config.anthropic,
      ...reading,
    }),
    createQwenFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.qwen,
      ...reading,
    }),
    createKimiFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.kimi,
      ...reading,
    }),
    createDeepSeekFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.deepseek,
      ...reading,
    }),
    createGlmFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.glm, ...reading }),
    createMiniMaxFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.minimax,
      ...reading,
    }),
    createGoogleFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.google,
      ...reading,
    }),
    createXaiFamily({ tokenizer: openAiTokenizerResources(), executor, ...config.xai, ...reading }),
    createXiaomiFamily({
      tokenizer: openAiTokenizerResources(),
      executor,
      ...config.xiaomi,
      ...reading,
    }),
    createOpenAiDecisionsFamily(),
    createOpenAiDirectDecisionsFamily(),
    createJevFamily(),
    createOpenAiLiveFamily({ tokenizers: executor }),
    ...releaseGenerationFamilies(),
    createRetrievalEmbeddingFamily(),
    createRetrievalRerankFamily(),
    createJinaEmbeddingFamily(),
    createJinaRerankFamily(),
  ])
}

/** The generation families of the release: images, video, voice and song. */
export function releaseGenerationFamilies(): readonly PiFamily<PiGenerationBinding>[] {
  return [
    createOpenAiImagesFamily(),
    createFalFamily(),
    createGoogleVideoFamily(),
    createGoogleSpeechFamily(),
    createGoogleSongFamily(),
    ...createBytedanceFamilies(),
    ...createQwenGenerationFamilies(),
    ...createStudiosFamilies(),
  ]
}
