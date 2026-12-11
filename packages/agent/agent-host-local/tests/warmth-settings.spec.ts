import { defineSettings, independentDefinition } from '@omne-harness/settings'
import { describe, expect, it } from 'vitest'
import {
  RUNNING_WARMTH_MS,
  cacheWarmthItems,
  cacheWarmthSettings,
  warmthWishOf,
} from '../src/warmth-settings.ts'

const HOUR = 60 * 60 * 1000

describe('the warmth settings a tenant holds', () => {
  it('are a declaration the independent settings take: a declaration they refuse is seen by no tenant', () => {
    expect(defineSettings(cacheWarmthSettings).kind).toBe('defined')
    expect(independentDefinition(cacheWarmthSettings).items.map(item => item.id)).toEqual([
      cacheWarmthItems.running,
      cacheWarmthItems.idleHours,
    ])
  })

  it('keep a running run warm and no idle one, where the tenant set nothing', () => {
    expect(warmthWishOf(new Map())).toEqual({ runningMs: RUNNING_WARMTH_MS, idleMs: 0 })
    const defaults = new Map(
      cacheWarmthSettings.items.map(item => [
        item.id,
        item.default.kind === 'value' ? item.default.value : undefined,
      ]),
    )
    expect(warmthWishOf(defaults)).toEqual({ runningMs: RUNNING_WARMTH_MS, idleMs: 0 })
  })

  it('turn the warmth of a running run off, and count the idle span in hours', () => {
    const set = (running: unknown, hours: unknown) =>
      warmthWishOf(
        new Map([
          [cacheWarmthItems.running, running],
          [cacheWarmthItems.idleHours, hours],
        ]),
      )
    expect(set(false, 0)).toEqual({ runningMs: 0, idleMs: 0 })
    expect(set(true, 3)).toEqual({ runningMs: RUNNING_WARMTH_MS, idleMs: 3 * HOUR })
    // A value that is no whole count of hours keeps none while idle.
    for (const hours of [-1, 1.5, '2', null, Number.NaN]) expect(set(true, hours).idleMs).toBe(0)
  })
})
