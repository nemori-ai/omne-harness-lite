import { DEFAULT_COMPACTION_CONFIGURATION } from '@omne-harness/context-compaction'
import {
  DEFAULT_REWRITE_LINE,
  LEAST_SHARE_PERCENT,
  rewriteItems,
  rewriteLineOf,
  rewriteSettings,
} from '@omne-harness/request-context'
import { defineSettings } from '@omne-harness/settings'
import { expect, it } from 'vitest'

const itemOf = (id: string) => rewriteSettings.items.find(item => item.id === id)

it('declares both numbers with their bounds and defaults', () => {
  expect(defineSettings(rewriteSettings).kind).toBe('defined')
  expect(itemOf(rewriteItems.unusedMinutes)).toMatchObject({
    valueSchema: { type: 'integer', minimum: 0, maximum: 1440 },
    default: { kind: 'value', value: 55 },
  })
  expect(itemOf(rewriteItems.sharePercent)).toMatchObject({
    valueSchema: { type: 'integer', minimum: 15, maximum: 100 },
    default: { kind: 'value', value: 20 },
  })
})

it('takes what the tenant holds, nought minutes too, and the default for what it does not', () => {
  expect(rewriteLineOf(new Map())).toEqual(DEFAULT_REWRITE_LINE)
  expect(rewriteLineOf(new Map([[rewriteItems.unusedMinutes, 0]]))).toEqual({
    unusedMinutes: 0,
    sharePercent: 20,
  })
  const both = new Map<string, unknown>([
    [rewriteItems.unusedMinutes, 5],
    [rewriteItems.sharePercent, 40],
  ])
  expect(rewriteLineOf(both)).toEqual({ unusedMinutes: 5, sharePercent: 40 })
  expect(rewriteLineOf(new Map([[rewriteItems.sharePercent, 'forty']]))).toEqual(
    DEFAULT_REWRITE_LINE,
  )
})

// What the default provider leaves is at most this share of the window: a line above it is one that always saves.
it('takes no share a compaction would not get under', () => {
  expect(LEAST_SHARE_PERCENT).toBeGreaterThan(
    DEFAULT_COMPACTION_CONFIGURATION.postCompactionMaxPercent,
  )
})
