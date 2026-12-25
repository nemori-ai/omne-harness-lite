import { expect, it } from 'vitest'

const rootEntry = await import('@omne-harness/pi-ai-anthropic')
const testingEntry = await import('@omne-harness/pi-ai-anthropic/testing')

it('the root entry exports the family factory, the profiles, the resources and the records', () => {
  const root: object = rootEntry
  expect(Object.keys(root).toSorted()).toEqual([
    'ANTHROPIC_OWNER',
    'ANTHROPIC_RECORDS',
    'TokenizerResourceError',
    'anthropicTokenizerResources',
    'createAnthropicFamily',
    'officialAnthropicProfiles',
  ])
})

it('the subpath entry testing exports the family over a given record table', () => {
  const testing: object = testingEntry
  expect(Object.keys(testing).toSorted()).toEqual(['defineAnthropicFamily'])
})
