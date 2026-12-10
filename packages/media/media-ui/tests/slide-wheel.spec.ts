import { expect, it } from 'vitest'
import {
  emptySlideWheel,
  slideAfterWheel,
  slideWheel,
  SLIDE_WHEEL_GAP_MS,
  type SlideWheelSample,
} from '../src/view/preview/slide-wheel.ts'
const sample = (extra: Partial<SlideWheelSample> = {}): SlideWheelSample => ({
  deltaX: 0,
  deltaY: 100,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  time: 0,
  ...extra,
})
it('turns one pixel notch, every discrete line notch, and at most once through inertia', () => {
  let state = emptySlideWheel()
  let turns = 0
  for (const [time, deltaY] of [
    [0, 8],
    [10, 20],
    [20, 30],
    [40, 100],
    [80, 60],
    [130, 20],
    [190, 1],
  ] as const) {
    const result = slideWheel(state, sample({ time, deltaY }))
    state = result.state
    turns += Math.abs(result.step)
  }
  expect(turns).toBe(1)
  expect(slideWheel(state, sample({ time: 190 + SLIDE_WHEEL_GAP_MS + 1 })).step).toBe(1)
  expect(slideWheel(emptySlideWheel(), sample()).step).toBe(1)
  for (const deltaMode of [1, 2]) {
    const first = slideWheel(emptySlideWheel(), sample({ deltaMode, deltaY: 1 }))
    expect(first.step).toBe(1)
    expect(slideWheel(first.state, sample({ deltaMode, deltaY: -1, time: 10 })).step).toBe(-1)
  }
})
it('leaves horizontal gestures, zoom modifiers, and invalid samples to the browser', () => {
  for (const extra of [
    { deltaX: 100, deltaY: 80 },
    { deltaY: 0 },
    { ctrlKey: true },
    { metaKey: true },
    { deltaY: NaN },
    { time: Infinity },
    { deltaMode: 3 },
  ]) {
    expect(slideWheel(emptySlideWheel(), sample(extra))).toEqual({
      state: emptySlideWheel(),
      handled: false,
      step: 0,
    })
  }
  expect(slideAfterWheel(0, 10, -1)).toBe(0)
  expect(slideAfterWheel(9, 10, 1)).toBe(9)
})
it('seed 6202505: 2000 continuous pixel gestures never turn more than once and every page stays bounded', () => {
  let seed = 6202505
  const random = (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % max
  }
  for (let trial = 0; trial < 2000; trial++) {
    let state = emptySlideWheel(),
      time = 0,
      count = random(500) + 1,
      at = random(count),
      turns = 0
    for (let event = 0; event < 100; event++) {
      time += random(40)
      const result = slideWheel(
        state,
        sample({ time, deltaY: (random(200) + 1) * (random(2) ? 1 : -1) }),
      )
      state = result.state
      turns += Math.abs(result.step)
      at = slideAfterWheel(at, count, result.step)
      expect(turns).toBeLessThanOrEqual(1)
      expect(at).toBeGreaterThanOrEqual(0)
      expect(at).toBeLessThan(count)
    }
    const next = slideWheel(state, sample({ time: time + SLIDE_WHEEL_GAP_MS + 1 }))
    expect(next.step).toBe(1)
  }
})

it('accumulates small deltas in one direction and restarts accumulation on reversal', () => {
  let state = emptySlideWheel()
  const steps = [18, 19, -18, -16, -6].map((deltaY, time) => {
    const result = slideWheel(state, sample({ deltaY, time }))
    state = result.state
    return result.step
  })
  expect(steps).toEqual([0, 0, 0, 0, -1])
})

it('retains the consumed gesture at the exact quiet gap and recovers after a clock reset', () => {
  const first = slideWheel(emptySlideWheel(), sample({ time: 1000 }))
  const boundary = slideWheel(first.state, sample({ time: 1000 + SLIDE_WHEEL_GAP_MS }))
  expect(boundary.step).toBe(0)
  expect(slideWheel(boundary.state, sample({ time: 0 })).step).toBe(1)
  expect(slideWheel(first.state, sample({ deltaMode: 1 }))).toMatchObject({
    handled: true,
    step: 1,
    state: { consumed: false, distance: 0 },
  })
})
