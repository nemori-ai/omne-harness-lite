import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/pi-ai-openai')
const testingEntry = await import('@omne-harness/pi-ai-openai/testing')

it('the root entry exports the families, the profiles, the resources, the records and their reasoning format', () => {
  const root: object = rootEntry
  expect(Object.keys(root).toSorted()).toEqual([
    'OPENAI_DECISIONS_OWNER',
    'OPENAI_DECISIONS_RECORDS',
    'OPENAI_DIRECT_DECISIONS_OWNER',
    'OPENAI_DIRECT_DECISIONS_RECORDS',
    'OPENAI_IMAGES_OWNER',
    'OPENAI_IMAGES_RECORDS',
    'OPENAI_IMAGE_GUIDES',
    'OPENAI_LIVE_OWNER',
    'OPENAI_LIVE_RECORDS',
    'OPENAI_OWNER',
    'OPENAI_REASONING_FORMAT',
    'OPENAI_RECORDS',
    'createOpenAiDecisionsFamily',
    'createOpenAiDirectDecisionsFamily',
    'createOpenAiFamily',
    'createOpenAiImagesFamily',
    'createOpenAiLiveFamily',
    'officialOpenAiDecisionsProfiles',
    'officialOpenAiImagesProfiles',
    'officialOpenAiLiveProfiles',
    'officialOpenAiProfiles',
    'openAiTokenizerResources',
  ])
})

it('the subpath entry testing exports the family over a given record table', () => {
  const testing: object = testingEntry
  expect(Object.keys(testing).toSorted()).toEqual(['defineOpenAiFamily'])
})
