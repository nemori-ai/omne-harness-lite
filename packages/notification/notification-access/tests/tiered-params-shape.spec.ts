import { describe, expect, it } from 'vitest'
import {
  TIERED_KIND,
  tieredDefaults,
  tieredParamsSchema,
} from '@omne-harness/notification-contract'
import {
  TIERED_BEAT_BATCH,
  TIERED_STRATEGY_KIND,
  isTieredParams,
} from '@omne-harness/notification-protocol'

const weekly = {
  name: 'weekly',
  schedule: { kind: 'weekly', weekdays: [1], times: ['09:00'] },
  boundMs: 86_400_000,
} as const
const full = {
  ...tieredDefaults(30),
  strong: { kind: 'batch', batch: 'weekly' },
  batches: [...tieredDefaults(30).batches, weekly],
  assign: [
    { source: 'a.b', type: null, scope: null, batch: 'weekly' },
    { source: 'a.b', type: 't', scope: { kind: 'subject', equals: 'x' }, batch: 'weekly' },
    { source: 'a.b', type: 't', scope: { kind: 'subject-prefix', prefix: 'x/' }, batch: 'beat' },
    { source: 'a.b', type: 't', scope: { kind: 'all' }, batch: 'beat' },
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
  rate: { windowMs: 3_600_000, max: 2 },
  remind: null,
  debounceMs: 5000,
}

describe('the shape of the official kind as a client knows it', () => {
  it('names the kind the domain registers', () => {
    expect(TIERED_STRATEGY_KIND).toBe(TIERED_KIND)
    expect(tieredDefaults(30).batches.map(batch => batch.name)).toEqual([TIERED_BEAT_BATCH])
  })

  it('takes every value the kind takes', () => {
    for (const params of [tieredDefaults(null), tieredDefaults(30), full]) {
      expect(tieredParamsSchema.safeParse(params).success).toBe(true)
      expect(isTieredParams(params)).toBe(true)
    }
  })

  it('refuses what has another shape, field by field', () => {
    const broken: readonly unknown[] = [
      null,
      [],
      { ...full, strong: { kind: 'later' } },
      { ...full, batches: [{ ...weekly, schedule: { kind: 'weekly', weekdays: [], times: [] } }] },
      { ...full, batches: [{ ...weekly, schedule: { kind: 'weekly', weekdays: [7], times: [] } }] },
      { ...full, batches: [{ ...weekly, schedule: { kind: 'every', minutes: 0 } }] },
      { ...full, assign: [{ source: 'a.b', type: 't', scope: { kind: 'one' }, batch: 'beat' }] },
      { ...full, quiet: [{ ...full.quiet[0], from: '25:00' }] },
      { ...full, quiet: [{ ...full.quiet[0], breakthrough: { named: 'yes', types: [] } }] },
      { ...full, holdWhenBusy: 'no' },
      { ...full, rate: { windowMs: 1 } },
      { ...full, remind: { afterMs: -1 } },
      { ...full, debounceMs: 1.5 },
    ]
    for (const params of broken) {
      expect(tieredParamsSchema.safeParse(params).success, JSON.stringify(params)).toBe(false)
      expect(isTieredParams(params), JSON.stringify(params)).toBe(false)
    }
  })
})
