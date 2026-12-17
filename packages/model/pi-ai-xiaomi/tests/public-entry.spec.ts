import { expect, it } from 'vitest'
import * as root from '@omne-harness/pi-ai-xiaomi'

it('the root entry exports the family factory, the profiles and the records', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'XIAOMI_RECORDS',
    'createXiaomiFamily',
    'officialXiaomiProfiles',
  ])
})

it('offers the four user levels on every MiMo route as the native levels of the same name', () => {
  const profiles = root.officialXiaomiProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
    compactionTriggerPercent: '80',
  })
  const four = { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' }
  expect(Object.fromEntries(profiles.map(p => [p.suppliers[0].model, p.reasoningEfforts]))).toEqual(
    {
      'xiaomi/mimo-v2.6-flash': four,
      'xiaomi/mimo-v2.6-pro': four,
      'xiaomi/mimo-v2.6-pro-ultraspeed': four,
      'xiaomi/mimo-v2.6-flash-mopd': four,
    },
  )
})
