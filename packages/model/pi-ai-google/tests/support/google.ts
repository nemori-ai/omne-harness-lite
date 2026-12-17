import { createGoogleFamily, type GoogleFamilyConfig } from '@omne-harness/pi-ai-google'
import { openAiTokenizerResources } from '@omne-harness/pi-ai-openai'
import { testExecutor } from './executor.ts'

const executor = await testExecutor([openAiTokenizerResources()])
const config: GoogleFamilyConfig = {
  tokenizer: openAiTokenizerResources(),
  executor,
  limits: {
    toolArguments: {
      maxDepth: 32,
      maxItems: 1_024,
      maxMembers: 256,
      maxNumberLength: 64,
    },
  },
  margin: {
    percent: '10',
    source: {
      owner: 'pi-ai-google-tests',
      name: 'margin',
      revision: '1',
      digest: 'a'.repeat(64),
    },
  },
}

export const FAMILY = createGoogleFamily(config)
