import { expect, it } from 'vitest'
import * as root from '@omne-harness/pi-ai-xiaomi'

it('the root entry exports the family factory, the profiles and the records', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'XIAOMI_RECORDS',
    'createXiaomiFamily',
    'officialXiaomiProfiles',
  ])
})

it('offers low to xhigh on every MiMo route', () => {
  const profiles = root.officialXiaomiProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
    compactionTriggerPercent: '80',
  })
  const four = ['low', 'medium', 'high', 'xhigh']
  expect(Object.fromEntries(profiles.map(p => [p.suppliers[0].model, p.reasoningEfforts]))).toEqual(
    {
      'xiaomi/mimo-v2.6-flash': four,
      'xiaomi/mimo-v2.6-pro': four,
      'xiaomi/mimo-v2.6-pro-ultraspeed': four,
      'xiaomi/mimo-v2.6-flash-mopd': four,
    },
  )
})
