import { expect, it } from 'vitest'

it('the root entry exports the family factory, the profiles, the resources and the records', async () => {
  const root: object = await import('@omne-harness/pi-ai-anthropic')
  expect(Object.keys(root).toSorted()).toEqual([
    'ANTHROPIC_OWNER',
    'ANTHROPIC_RECORDS',
    'TokenizerResourceError',
    'anthropicTokenizerResources',
    'createAnthropicFamily',
    'officialAnthropicProfiles',
  ])
})

it('the subpath entry testing exports the family over a given record table', async () => {
  const testing: object = await import('@omne-harness/pi-ai-anthropic/testing')
  expect(Object.keys(testing).toSorted()).toEqual(['defineAnthropicFamily'])
})
