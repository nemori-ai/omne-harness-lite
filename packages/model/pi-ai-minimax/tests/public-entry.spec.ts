import { expect, it } from 'vitest'
import * as root from '@omne-harness/pi-ai-minimax'

it('the root entry exports the family factory, the profiles and the records', () => {
  expect(Object.keys(root).toSorted()).toEqual([
    'MINIMAX_RECORDS',
    'createMiniMaxFamily',
    'officialMiniMaxProfiles',
  ])
})

it('offers the four user levels on M4 as the native levels of the same name', () => {
  const profiles = root.officialMiniMaxProfiles({
    retryPolicy: { owner: 'test', name: 'retry', revision: '1', digest: 'f'.repeat(64) },
    compactionTriggerPercent: '80',
  })
  expect(Object.fromEntries(profiles.map(p => [p.suppliers[0].model, p.reasoningEfforts]))).toEqual(
    { 'minimax/minimax-m4': { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' } },
  )
})
