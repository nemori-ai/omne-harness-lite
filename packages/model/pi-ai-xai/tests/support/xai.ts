import { createXaiFamily, type XaiFamilyConfig } from '@omne-harness/pi-ai-xai'
import { openAiTokenizerResources } from '@omne-harness/pi-ai-openai'
import { testExecutor } from './executor.ts'

const executor = await testExecutor([openAiTokenizerResources()])
const config: XaiFamilyConfig = {
  tokenizer: openAiTokenizerResources(),
  executor,
  limits: {
    toolArguments: {
      maxBytes: 65_536,
      maxDepth: 32,
      maxItems: 1_024,
      maxMembers: 256,
      maxStringLength: 65_536,
      maxNumberLength: 64,
    },
    maxReasoningText: 65_536,
  },
  margin: {
    percent: '10',
    source: {
      owner: 'pi-ai-xai-tests',
      name: 'margin',
      revision: '1',
      digest: 'a'.repeat(64),
    },
  },
}

export const FAMILY = createXaiFamily(config)
