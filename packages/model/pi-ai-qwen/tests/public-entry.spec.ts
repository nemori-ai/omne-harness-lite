import { expect, it } from 'vitest'

it('the root entry exports the family factories, the profiles, the records and their reasoning format', async () => {
  const root: object = await import('@omne-harness/pi-ai-qwen')
  expect(Object.keys(root).toSorted()).toEqual([
    'QWEN_GUIDES',
    'QWEN_OWNER',
    'QWEN_REASONING_FORMAT',
    'QWEN_RECORDS',
    'QWEN_SPEECH_OWNER',
    'QWEN_SPEECH_RECORDS',
    'QWEN_TRANSCRIPTIONS_OWNER',
    'QWEN_TRANSCRIPTIONS_RECORDS',
    'QWEN_VIDEOS_OWNER',
    'QWEN_VIDEOS_RECORDS',
    'createQwenFamily',
    'createQwenGenerationFamilies',
    'officialQwenGenerationProfiles',
    'officialQwenProfiles',
  ])
})
