import { expect, it } from 'vitest'
import * as root from '@omne-harness/pi-ai-xai'

it('the root entry exports the family factory, the profiles and the records', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'XAI_RECORDS',
    'createXaiFamily',
    'officialXaiProfiles',
  ])
})

it('offers low to xhigh on both Grok models', () => {
  const profiles = root.officialXaiProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
    compactionTriggerPercent: '80',
  })
  const four = ['low', 'medium', 'high', 'xhigh']
  expect(Object.fromEntries(profiles.map(p => [p.suppliers[0].model, p.reasoningEfforts]))).toEqual(
    { 'x-ai/grok-4.6': four, 'x-ai/grok-4.7': four },
  )
})
