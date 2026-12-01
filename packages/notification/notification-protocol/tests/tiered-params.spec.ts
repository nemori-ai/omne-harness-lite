import { describe, expect, it } from 'vitest'
import { TIERED_BEAT_BATCH, isTieredParams, type TieredParamsBody } from '../src/index.ts'

const FULL: TieredParamsBody = {
  strong: { kind: 'batch', batch: 'weekly' },
  batches: [
    { name: TIERED_BEAT_BATCH, schedule: { kind: 'every', minutes: 30 }, boundMs: 0 },
    {
      name: 'weekly',
      schedule: { kind: 'weekly', weekdays: [1], times: ['09:00'] },
      boundMs: 60_000,
    },
    { name: 'never', schedule: { kind: 'none' }, boundMs: 0 },
  ],
  assign: [
    { source: 'a.b', type: null, scope: null, batch: 'weekly' },
    { source: 'a.b', type: 't', scope: { kind: 'all' }, batch: 'weekly' },
    { source: 'a.b', type: 't', scope: { kind: 'subject', equals: 'x' }, batch: 'weekly' },
    { source: 'a.b', type: 't', scope: { kind: 'subject-prefix', prefix: 'x/' }, batch: 'weekly' },
  ],
  quiet: [
    {
      weekdays: [0, 6],
      from: '22:00',
      to: '08:00',
      breakthrough: { named: true, types: [{ source: 'a.b', type: 't' }] },
    },
  ],
  holdWhenBusy: true,
  rate: { windowMs: 3_600_000, max: 4 },
  remind: { afterMs: 0 },
  debounceMs: 0,
}
const PLAIN: TieredParamsBody = {
  ...FULL,
  strong: { kind: 'now' },
  assign: [],
  quiet: [],
  rate: null,
  remind: null,
}
const [, weekly] = FULL.batches
const [night] = FULL.quiet

describe('the shape of the params of the official strategy kind', () => {
  it.each([
    ['every field filled', FULL],
    ['the optional ones empty or null', PLAIN],
  ])('takes %s', (_label, params) => {
    expect(isTieredParams(params)).toBe(true)
  })

  it.each([
    ['null', null],
    ['a list', []],
    ['a strong that names no way', { ...FULL, strong: { kind: 'later' } }],
    ['a strong batch with no name', { ...FULL, strong: { kind: 'batch', batch: '' } }],
    ['batches that are no list', { ...FULL, batches: {} }],
    ['a batch with no name', { ...FULL, batches: [{ ...weekly, name: '' }] }],
    ['a batch with a negative bound', { ...FULL, batches: [{ ...weekly, boundMs: -1 }] }],
    [
      'a schedule of an unknown kind',
      { ...FULL, batches: [{ ...weekly, schedule: { kind: 'x' } }] },
    ],
    [
      'every zero minutes',
      { ...FULL, batches: [{ ...weekly, schedule: { kind: 'every', minutes: 0 } }] },
    ],
    [
      'a week with no day',
      {
        ...FULL,
        batches: [{ ...weekly, schedule: { kind: 'weekly', weekdays: [], times: ['09:00'] } }],
      },
    ],
    [
      'a weekday of seven',
      { ...FULL, batches: [{ ...weekly, schedule: { kind: 'weekly', weekdays: [7], times: [] } }] },
    ],
    [
      'a time that is none',
      {
        ...FULL,
        batches: [{ ...weekly, schedule: { kind: 'weekly', weekdays: [1], times: ['9:00'] } }],
      },
    ],
    [
      'an assignment with no source',
      { ...FULL, assign: [{ source: '', type: null, scope: null, batch: 'weekly' }] },
    ],
    [
      'an assignment with an empty type',
      { ...FULL, assign: [{ source: 'a.b', type: '', scope: null, batch: 'weekly' }] },
    ],
    [
      'an assignment with an unknown scope',
      { ...FULL, assign: [{ source: 'a.b', type: 't', scope: { kind: 'one' }, batch: 'weekly' }] },
    ],
    [
      'a subject scope with no subject',
      {
        ...FULL,
        assign: [
          { source: 'a.b', type: 't', scope: { kind: 'subject', equals: '' }, batch: 'weekly' },
        ],
      },
    ],
    [
      'a prefix scope with no prefix',
      {
        ...FULL,
        assign: [
          {
            source: 'a.b',
            type: 't',
            scope: { kind: 'subject-prefix', prefix: '' },
            batch: 'weekly',
          },
        ],
      },
    ],
    [
      'an assignment with no batch',
      { ...FULL, assign: [{ source: 'a.b', type: 't', scope: null, batch: '' }] },
    ],
    ['a quiet period that ends at 25:00', { ...FULL, quiet: [{ ...night, to: '25:00' }] }],
    ['a quiet period with no day', { ...FULL, quiet: [{ ...night, weekdays: [] }] }],
    [
      'a breakthrough whose named is a word',
      { ...FULL, quiet: [{ ...night, breakthrough: { named: 'yes', types: [] } }] },
    ],
    [
      'a breakthrough type with no type',
      { ...FULL, quiet: [{ ...night, breakthrough: { named: true, types: [{ source: 'a.b' }] } }] },
    ],
    ['hold when busy as a word', { ...FULL, holdWhenBusy: 'no' }],
    ['a rate with no count', { ...FULL, rate: { windowMs: 1 } }],
    ['a rate that is a number', { ...FULL, rate: 3 }],
    ['a reminder after a negative time', { ...FULL, remind: { afterMs: -1 } }],
    ['a debounce of a fraction', { ...FULL, debounceMs: 1.5 }],
  ])('refuses %s', (_label, params) => {
    expect(isTieredParams(params)).toBe(false)
  })
})
