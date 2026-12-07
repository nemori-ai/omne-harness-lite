import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { ANTHROPIC_RECORDS } from '@omne-harness/pi-ai-anthropic'
import { DEEPSEEK_RECORDS } from '@omne-harness/pi-ai-deepseek'
import { GLM_RECORDS } from '@omne-harness/pi-ai-glm'
import { JEV_RECORDS } from '@omne-harness/pi-ai-jev'
import { KIMI_RECORDS } from '@omne-harness/pi-ai-kimi'
import {
  OPENAI_DECISIONS_RECORDS,
  OPENAI_DIRECT_DECISIONS_RECORDS,
  OPENAI_IMAGES_RECORDS,
  OPENAI_LIVE_RECORDS,
  OPENAI_RECORDS,
} from '@omne-harness/pi-ai-openai'
import { QWEN_RECORDS } from '@omne-harness/pi-ai-qwen'
import { productNameUses } from '@omne-harness/pi-ai-transport/testing'
import { LAB_ANTHROPIC, LAB_OPENAI, LAB_OPENAI_RESPONSES } from './support/lab.ts'

// Withdrawing a record deletes its own evidence and nothing else: a test of the host binds the
// records of the tests, never a product record picked by name or position. The product profiles
// themselves are kept whole in fixtures/official-profiles.json.
it('names a product record nowhere but as the upstream a lab record was recorded on', () => {
  expect(
    productNameUses({
      tests: fileURLToPath(new URL('.', import.meta.url)),
      tables: {
        OPENAI_RECORDS,
        OPENAI_DECISIONS_RECORDS,
        OPENAI_DIRECT_DECISIONS_RECORDS,
        OPENAI_IMAGES_RECORDS,
        OPENAI_LIVE_RECORDS,
        ANTHROPIC_RECORDS,
        DEEPSEEK_RECORDS,
        GLM_RECORDS,
        JEV_RECORDS,
        KIMI_RECORDS,
        QWEN_RECORDS,
      },
      evidence: [],
      lab: {
        file: 'support/lab.ts',
        routes: [LAB_OPENAI, LAB_OPENAI_RESPONSES, LAB_ANTHROPIC].map(record => record.route.model),
      },
    }),
  ).toEqual([])
})
