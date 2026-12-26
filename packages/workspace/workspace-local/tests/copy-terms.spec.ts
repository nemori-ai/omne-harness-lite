import { expect, it } from 'vitest'
import { copyTermsIn, workspaceCopiesSettings } from '../src/index.ts'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

it('gives what the specification says where a tenant set nothing', () => {
  expect(copyTermsIn({})).toEqual({
    holdAfter: 2,
    giveUpAfter: 5,
    holdMs: 15 * MINUTE,
    checkMs: 10 * MINUTE,
    awayMs: 5 * MINUTE,
    keepLandingMs: 30 * DAY,
    keepDiscardedMs: 14 * DAY,
    most: 12,
  })
})

it('takes each value a tenant set, and never one that is none: the place is kept for an hour at most', () => {
  expect(copyTermsIn({ hold: 60, most: 1 })).toMatchObject({ holdMs: 60 * MINUTE, most: 1 })
  for (const wrong of [{ hold: 61 }, { hold: 0 }, { 'sent-back': '5' }, { check: 1.5 }])
    expect(copyTermsIn(wrong)).toBeNull()
})

it('is set by a tenant alone, and every item says what clearing it goes back to', () => {
  const { items } = workspaceCopiesSettings
  expect(items.map(({ id }) => id)).toEqual([
    'check',
    'sent-back',
    'hold',
    'away',
    'keep-landings',
    'keep-discarded',
    'most',
  ])
  for (const { category, presentation, default: usual } of items) {
    expect(category).toBe('placement-identity')
    expect(presentation.clear).toContain(String(usual.kind === 'value' && usual.value))
  }
})
