import { describe, expect, it } from 'vitest'
import {
  evaluateOnlineHandoffSensor,
  type OnlineHandoffSensorInput,
} from '../src/handoff-sensor.ts'

type Line = 'epsilon' | 'steps' | 'handoffSteps' | 'versionFreeBits' | 'versionBitCost'
const read = (
  input: Omit<OnlineHandoffSensorInput, Line> & Partial<Pick<OnlineHandoffSensorInput, Line>>,
) => {
  const line = { epsilon: 0.05, steps: 300, handoffSteps: 2000 }
  const versions = { versionFreeBits: 3.6, versionBitCost: 0.03 }
  return evaluateOnlineHandoffSensor({ ...line, ...versions, ...input })
}

it('stays inside the lossless envelope below the distortion threshold', () => {
  expect(
    read({
      epoch: 6,
      requiredHotTokens: 36_000,
      hotCapacityTokens: 53_000,
      evictedHighPriorityTokens: 0,
      totalHighPriorityTokens: 24_000,
      duplicateSymbolVersionsMax: 4,
    }),
  ).toEqual({
    epoch: 6,
    saturationRatio: 0.6792,
    evictedSpineLossRatio: 0,
    coldSymbolCollisionEntropy: 2,
    estimatedDistortion: 0,
    epsilon: 0.05,
    steps: 300,
    handoffSteps: 2000,
    verdict: 'compact-continue',
    dominantReason: 'within-lossless-envelope',
  })
})

it('advises handoff once hot saturation crosses the threshold', () => {
  expect(
    read({
      epoch: 14,
      requiredHotTokens: 62_000,
      hotCapacityTokens: 53_000,
      evictedHighPriorityTokens: 4_500,
      totalHighPriorityTokens: 30_000,
      duplicateSymbolVersionsMax: 16,
    }),
  ).toEqual({
    epoch: 14,
    saturationRatio: 1.1698,
    evictedSpineLossRatio: 0.15,
    coldSymbolCollisionEntropy: 4,
    estimatedDistortion: 0.15,
    epsilon: 0.05,
    steps: 300,
    handoffSteps: 2000,
    verdict: 'handoff-advised',
    dominantReason: 'hot-state-saturation',
  })
})

it('advises handoff immediately when the hot capacity is zero or negative', () => {
  const reading = read({
    epoch: 1,
    requiredHotTokens: 100,
    hotCapacityTokens: 0,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 1,
    duplicateSymbolVersionsMax: 1,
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
  }
  expect(read({ ...base, requiredHotTokens: 1051 }).verdict).toBe('compact-continue')
  expect(read({ ...base, requiredHotTokens: 1054 }).verdict).toBe('handoff-advised')
})

it('names cold version collision as the dominant wall when it is the only breach', () => {
  const reading = read({
    epoch: 20,
    requiredHotTokens: 10,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 1000,
    duplicateSymbolVersionsMax: 64,
  })
  expect(reading.verdict).toBe('handoff-advised')
  expect(reading.dominantReason).toBe('cold-version-collision')
  expect(reading.estimatedDistortion).toBeCloseTo(0.072, 4)
})

it('counts evicted high-priority state in the closed form', () => {
  const evicted = read({
    epoch: 5,
    requiredHotTokens: 900,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 5000,
    totalHighPriorityTokens: 20_000,
    duplicateSymbolVersionsMax: 1,
  })
  expect(evicted.dominantReason).toBe('hot-state-saturation')
  expect(evicted.estimatedDistortion).toBeCloseTo(0.25, 4)
})

it('reads the wall that is passed the furthest, not the two together, and keeps the strict threshold', () => {
  const both = {
    epoch: 5,
    requiredHotTokens: 100,
    hotCapacityTokens: 100,
    evictedHighPriorityTokens: 4,
    totalHighPriorityTokens: 100,
    duplicateSymbolVersionsMax: 32,
  }
  const reading = read(both)
  expect(reading.estimatedDistortion).toBe(0.042)
  expect(reading.dominantReason).toBe('cold-version-collision')
  expect(reading.verdict).toBe('compact-continue')
  const edge = read({
    ...both,
    duplicateSymbolVersionsMax: 1,
    epsilon: 0.04,
  })
  expect(edge.verdict).toBe('compact-continue')
})

it('names the earlier wall when two walls tie exactly', () => {
  const base = {
    epoch: 9,
    requiredHotTokens: 100,
    hotCapacityTokens: 100,
    duplicateSymbolVersionsMax: 1,
  }
  const hotCold = read({
    ...base,
    evictedHighPriorityTokens: 9,
    totalHighPriorityTokens: 125,
    duplicateSymbolVersionsMax: 64,
  })
  expect(hotCold.dominantReason).toBe('hot-state-saturation')
})

describe('the steps a session has walked', () => {
  const healthy = {
    epoch: 6,
    requiredHotTokens: 100,
    hotCapacityTokens: 1000,
    evictedHighPriorityTokens: 0,
    totalHighPriorityTokens: 100,
    duplicateSymbolVersionsMax: 1,
  }

  it.each([
    [1999, 'compact-continue', 'within-lossless-envelope'],
    [2000, 'handoff-advised', 'steps-reached'],
    [2100, 'handoff-advised', 'steps-reached'],
  ])('%i of 2000 with nothing distorted: %s', (steps, verdict, dominantReason) => {
    expect(read({ ...healthy, steps })).toMatchObject({ verdict, dominantReason, steps })
  })

  it('names the distortion when it is reached first, and when both are', () => {
    const distorted = { ...healthy, requiredHotTokens: 2000 }
    for (const steps of [10, 2000])
      expect(read({ ...distorted, steps })).toMatchObject({
        verdict: 'handoff-advised',
        dominantReason: 'hot-state-saturation',
      })
  })
})
