import { describe, expect, it } from 'vitest'
import {
  NEW_QUIET,
  batchInUse,
  batchLabel,
  countOf,
  durationOf,
  durationText,
  timeOf,
  timesOf,
  unusedBatchName,
  weekdaysWith,
  withBatchAdded,
  withBatchRemoved,
  withQuiet,
  type Unit,
} from '../src/model/strategy-form.ts'
import { TIERED } from './fixtures/preferences.ts'

describe('durations as the person types them', () => {
  const rows: readonly (readonly [number, Unit, string])[] = [
    [0, 'minutes', '0'],
    [60_000, 'minutes', '1'],
    [3_600_000, 'minutes', '60'],
    [86_400_000, 'minutes', '1440'],
    [0, 'seconds', '0'],
    [1000, 'seconds', '1'],
    [45_000, 'seconds', '45'],
  ]
  it.each(rows)('%i ms reads as %s %s and back', (ms, unit, text) => {
    expect(durationText(ms, unit)).toBe(text)
    expect(durationOf(text, unit, 0)).toBe(ms)
  })

  const wrong: readonly (readonly [string, number])[] = [
    ['', 0],
    ['abc', 0],
    ['1.5', 0],
    ['-1', 0],
    ['0', 1],
    ['1e3', 0],
  ]
  it.each(wrong)('%j with at least %i is not a count', (text, least) => {
    expect(countOf(text, least)).toBeNull()
    expect(durationOf(text, 'minutes', least)).toBeNull()
  })
})

describe('times of day', () => {
  it('takes HH:MM only', () => {
    expect(['08:00', ' 23:59 ', '24:00', '8:00', '0800'].map(timeOf)).toEqual([
      '08:00',
      '23:59',
      null,
      null,
      null,
    ])
  })
  it('splits a list of times on commas and spaces', () => {
    expect(timesOf('09:00, 13:30，18:00')).toEqual(['09:00', '13:30', '18:00'])
    expect(timesOf('09:00, 9:30')).toBeNull()
    expect(timesOf('  ')).toBeNull()
  })
})

describe('the lists', () => {
  it('a new batch takes a name not used yet', () => {
    const one = withBatchAdded(TIERED)
    expect(one.batches).toEqual([
      ...TIERED.batches,
      { name: '批 2', schedule: { kind: 'every', minutes: 60 }, boundMs: 0 },
    ])
    const taken = { ...TIERED, batches: [{ ...TIERED.batches[0]!, name: '批 2' }] }
    expect(unusedBatchName(taken)).toBe('批 3')
  })
  it('a batch is in use while the strong notifications or an assignment name it', () => {
    expect(batchInUse(TIERED, 'daily')).toBe(false)
    expect(batchInUse({ ...TIERED, strong: { kind: 'batch', batch: 'daily' } }, 'daily')).toBe(true)
    const assigned = { source: 'demo.things', type: null, scope: null, batch: 'daily' }
    expect(batchInUse({ ...TIERED, assign: [assigned] }, 'daily')).toBe(true)
    expect(withBatchRemoved(TIERED, 'daily').batches).toEqual([])
  })
  it('a quiet span is added at the end, changed in place and removed', () => {
    const added = withQuiet(TIERED, 0, NEW_QUIET)
    expect(added.quiet).toEqual([NEW_QUIET])
    const late = { ...NEW_QUIET, from: '23:00' }
    expect(withQuiet(added, 0, late).quiet).toEqual([late])
    expect(withQuiet(added, 0, null).quiet).toEqual([])
  })
  it('weekdays stay in order and never become none', () => {
    expect(weekdaysWith([3, 1], 0, true)).toEqual([0, 1, 3])
    expect(weekdaysWith([0, 1], 0, false)).toEqual([1])
    expect(weekdaysWith([2], 2, false)).toBeNull()
  })
})

describe('the name of a batch as a person reads it', () => {
  it('calls the batch of the beat by its word and every other batch by its own name', () => {
    expect(batchLabel('beat')).toBe('节拍')
    expect(batchLabel('daily')).toBe('daily')
  })
})
