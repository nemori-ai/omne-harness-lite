import { expect, it } from 'vitest'
import { evaluateOnlineHandoffSensor } from '../src/handoff-sensor.ts'

it('stays inside the lossless envelope below the distortion threshold', () => {
  expect(
    evaluateOnlineHandoffSensor({
      epoch: 6,
      requiredHotTokens: 36_000,
      hotCapacityTokens: 53_000,
      evictedHighPriorityTokens: 0,
      totalHighPriorityTokens: 24_000,
      duplicateSymbolVersionsMax: 4,
      recentFailedOrEmptyLookups: 0,
      recentTotalLookups: 3,
    }),
  ).toEqual({
    epoch: 6,
    saturationRatio: 0.6792,
    evictedSpineLossRatio: 0,
    coldSymbolCollisionEntropy: 2,
    lookupChurnRate: 0,
    estimatedDistortion: 0,
    epsilon: 0.05,
    verdict: 'compact-continue',
    dominantReason: 'within-lossless-envelope',
  })
})

it('advises handoff once hot saturation, collision and churn cross the threshold', () => {
  expect(
    evaluateOnlineHandoffSensor({
      epoch: 14,
      requiredHotTokens: 62_000,
      hotCapacityTokens: 53_000,
      evictedHighPriorityTokens: 4_500,
      totalHighPriorityTokens: 30_000,
      duplicateSymbolVersionsMax: 16,
      recentFailedOrEmptyLookups: 3,
      recentTotalLookups: 4,
    }),
  ).toEqual({
    epoch: 14,
    saturationRatio: 1.1698,
    evictedSpineLossRatio: 0.15,
    coldSymbolCollisionEntropy: 4,
    lookupChurnRate: 0.75,
    estimatedDistortion: 0.2442,
    epsilon: 0.05,
    verdict: 'handoff-advised',
    dominantReason: 'hot-state-saturation',
  })
})

it('advises handoff immediately when the hot capacity is zero or negative', () => {
  const reading = evaluateOnlineHandoffSensor({
    epoch: 1,
    requiredHotTokens: 100,
    hotCapacityTokens: 0,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 1,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 0,
    recentTotalLookups: 0,
  })
  expect(reading).toMatchObject({
    evictedSpineLossRatio: 1,
    estimatedDistortion: 1,
    verdict: 'handoff-advised',
    dominantReason: 'hot-capacity-zero-or-guard-overflow',
  })
  expect(reading.saturationRatio).toBe(Number.POSITIVE_INFINITY)
})

it('switches verdict right at the configured distortion threshold', () => {
  const base = {
    epoch: 4,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 1000,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 0,
    recentTotalLookups: 0,
    epsilon: 0.05,
  }
  expect(evaluateOnlineHandoffSensor({ ...base, requiredHotTokens: 1051 }).verdict).toBe(
    'compact-continue',
  )
  expect(evaluateOnlineHandoffSensor({ ...base, requiredHotTokens: 1054 }).verdict).toBe(
    'handoff-advised',
  )
})

it('names cold version collision as the dominant wall when it is the only breach', () => {
  const reading = evaluateOnlineHandoffSensor({
    epoch: 20,
    requiredHotTokens: 10,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 1000,
    duplicateSymbolVersionsMax: 64,
    recentFailedOrEmptyLookups: 0,
    recentTotalLookups: 0,
  })
  expect(reading.verdict).toBe('handoff-advised')
  expect(reading.dominantReason).toBe('cold-version-collision')
  expect(reading.estimatedDistortion).toBeCloseTo(0.072, 4)
})

it('counts evicted high-priority state and lookup churn in the closed form', () => {
  const evicted = evaluateOnlineHandoffSensor({
    epoch: 5,
    requiredHotTokens: 900,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 5000,
    totalHighPriorityTokens: 20_000,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 0,
    recentTotalLookups: 0,
  })
  expect(evicted.dominantReason).toBe('hot-state-saturation')
  expect(evicted.estimatedDistortion).toBeCloseTo(0.25, 4)
  const churn = evaluateOnlineHandoffSensor({
    epoch: 5,
    requiredHotTokens: 900,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 20_000,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 4,
    recentTotalLookups: 4,
  })
  expect(churn.dominantReason).toBe('lookup-retrieval-churn')
  expect(churn.estimatedDistortion).toBeCloseTo(0.1625, 4)
  const single = evaluateOnlineHandoffSensor({
    epoch: 5,
    requiredHotTokens: 900,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 20_000,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 1,
    recentTotalLookups: 1,
  })
  expect(single.lookupChurnRate).toBe(0)
  expect(single.verdict).toBe('compact-continue')
})

it('counts churn from exactly two lookups and keeps the strict verdict threshold', () => {
  const churn = evaluateOnlineHandoffSensor({
    epoch: 5,
    requiredHotTokens: 100,
    hotCapacityTokens: 100,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 100,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 1,
    recentTotalLookups: 2,
  })
  expect(churn.lookupChurnRate).toBe(0.5)
  expect(churn.estimatedDistortion).toBe(0.0375)
  expect(churn.verdict).toBe('compact-continue')
  const rate = 1 / 2
  const dChurn = (rate - 0.35) * 0.25
  const epsilon = 1 - (1 - 0) * (1 - 0) * (1 - dChurn)
  const boundary = evaluateOnlineHandoffSensor({
    epoch: 5,
    requiredHotTokens: 100,
    hotCapacityTokens: 100,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 100,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 1,
    recentTotalLookups: 2,
    epsilon,
  })
  expect(boundary.estimatedDistortion).toBe(Math.round(epsilon * 10000) / 10000)
  expect(boundary.verdict).toBe('compact-continue')
})

it('names the earlier wall when two walls tie exactly', () => {
  const base = {
    epoch: 9,
    requiredHotTokens: 100,
    hotCapacityTokens: 100,
    duplicateSymbolVersionsMax: 1,
    recentFailedOrEmptyLookups: 0,
    recentTotalLookups: 0,
  }
  const hotCold = evaluateOnlineHandoffSensor({
    ...base,
    evictedHighPriorityTokens: 9,
    totalHighPriorityTokens: 125,
    duplicateSymbolVersionsMax: 64,
  })
  expect(hotCold.dominantReason).toBe('hot-state-saturation')
  const hotChurn = evaluateOnlineHandoffSensor({
    ...base,
    evictedHighPriorityTokens: 13,
    totalHighPriorityTokens: 80,
    recentFailedOrEmptyLookups: 2,
    recentTotalLookups: 2,
  })
  expect(hotChurn.dominantReason).toBe('hot-state-saturation')
})
