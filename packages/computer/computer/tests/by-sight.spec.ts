import type { ActStep, OtherWay, StepRefusal, StepReport } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { barredIn, cameOf, partOf, withPlace } from '../src/by-sight.ts'
import type { Picture } from '../src/eyes.ts'

const click = (on: string | readonly [number, number]): ActStep => ({
  do: 'click',
  on,
  times: 1,
  held: [],
})
const press: ActStep = { do: 'press', key: 'a', held: [] }
const SENT: StepReport = { end: 'sent' }
const NOT_DONE: StepReport = { end: 'not-done' }
const no = (why: StepRefusal, open: readonly OtherWay[] = ['place']): StepReport => ({
  end: 'refused',
  why,
  open,
})
/** Twice as many pixels as points, of a part that begins at 10, 20. */
const picture = {
  image: { width: 200, height: 100 },
  part: { x: 10, y: 20, width: 100, height: 50 },
  window: [400, 300],
} as unknown as Picture

describe('the step that one way was refused for', () => {
  it.each(['no-quiet-way', 'unfit', 'disabled'] as const)('is told where it says %s', why => {
    expect(barredIn([click('a'), click('b')], [SENT, no(why)])).toEqual({ at: 1, on: 'b' })
    expect(barredIn([click('a')], [no(why)])).toEqual({ at: 0, on: 'a' })
    expect(barredIn([press], [no(why)])).toEqual({ at: 0, on: null })
  })
  it('is none where no place is open to it either', () => {
    expect(barredIn([click('a')], [no('no-quiet-way', ['keys', 'menu'])])).toBeUndefined()
    expect(barredIn([click('a')], [{ end: 'refused', why: 'secret' }])).toBeUndefined()
  })
  it('is none where it went by a place, or nothing was refused', () => {
    expect(barredIn([click([1, 2])], [no('no-quiet-way')])).toBeUndefined()
    expect(barredIn([click('a')], [SENT])).toBeUndefined()
  })
})

it('what came of the steps is told by the refusal first, and then by a place that it came to', () => {
  const both = [click('a'), click([1, 2])]
  expect(cameOf(both, [SENT, SENT])).toBe('by-place')
  expect(cameOf(both, [no('unfit'), NOT_DONE])).toBe('refused-one-way')
  expect(cameOf(both, [no('secret', []), NOT_DONE])).toBe('neither')
  expect(cameOf([click([1, 2]), click('a')], [SENT, no('unfit')])).toBe('refused-one-way')
  expect(cameOf([click('a'), press], [SENT, SENT])).toBe('neither')
  expect(cameOf([{ do: 'drag', from: 'a', to: [1, 2] }], [SENT])).toBe('by-place')
})

describe('a part of a picture', () => {
  it('is that part of the window, up to its very edges', () => {
    expect(partOf(picture, { x: 0, y: 0, width: 200, height: 100 })).toEqual(picture.part)
    expect(partOf(picture, { x: 100, y: 50, width: 20, height: 10 })).toEqual({
      x: 60,
      y: 45,
      width: 10,
      height: 5,
    })
  })
  it.each([
    { x: -1 },
    { y: -1 },
    { width: 0 },
    { height: 0 },
    { x: 1, width: 200 },
    { y: 1, height: 100 },
  ])('is none where it goes over them: %j', over => {
    expect(partOf(picture, { x: 0, y: 0, width: 10, height: 10, ...over })).toBeUndefined()
  })
})

describe('where a refused step goes in the picture', () => {
  const box = (x: number, y: number) => ({ x, y, width: 20, height: 10 })
  const reports = [no('unfit'), no('unfit'), SENT]
  it('is the middle of its element, told of that step alone', () => {
    // 40 to 60 by 30 to 40 in the window is 60 to 100 by 20 to 40 in the picture.
    expect(withPlace(reports, 1, picture, box(40, 30))).toEqual([
      reports[0],
      { ...reports[1], seenAt: [80, 30] },
      SENT,
    ])
    expect(withPlace(reports, 2, picture, box(40, 30))).toEqual(reports)
  })
  it.each([
    [0, 15, [0, 0]],
    [99, 64, [198, 98]],
  ])('may lie at the edge: %i %i', (x, y, seenAt) => {
    expect(withPlace(reports, 0, picture, box(x, y))[0]).toMatchObject({ seenAt })
  })
  it.each([
    [-1, 30],
    [40, 14],
    [100, 30],
    [40, 65],
  ])('is not told where it does not show: %i %i', (x, y) => {
    expect(withPlace(reports, 0, picture, box(x, y))).toEqual(reports)
  })
  it('is not told without a picture', () => {
    expect(withPlace(reports, 0, undefined, box(40, 30))).toEqual(reports)
  })
})
