import { expect, it } from 'vitest'
import { parseInstant } from '@omne-harness/utc-instant'
import { treeOf } from '../src/model/form.ts'
import { planText, rhythmText } from '../src/model/rhythm.ts'
import type { ScheduleCard } from '../src/model/words.ts'

const at = (text: string) => {
  const parsed = parseInstant(text)
  if (!parsed.ok) throw new Error(text)
  return parsed.value
}
const cron = (expression: string) =>
  treeOf({ kind: 'cron', expression, begin: '2026-12-01T00:00:00', until: null })
/** A time eight hours ahead of UTC, as the server says it: the instant and the clock there. */
const next = (utc: string, local: string) => ({
  at: at(utc),
  local,
  calendar: null,
  version: null,
})
const NOW = Date.parse('2026-12-21T16:30:00Z')
const on = (over: Partial<ScheduleCard>) =>
  planText({ control: 'active', standing: 'ready', next: null, ...over }, NOW)

it('says how often a rule runs, and nothing for one that has no plain saying', () => {
  expect(rhythmText(cron('30 8 * * *'))).toBe('每天 08:30')
  expect(rhythmText(cron('0 16 * * 5'))).toBe('每周五 16:00')
  expect(rhythmText(cron('5 9 * * 0,1'))).toBe('每周一、日 09:05')
  expect(rhythmText(treeOf({ kind: 'once', localAt: '2026-12-23T09:00:00' }))).toBe('一次')
  expect(rhythmText(cron('0 9 1 * *'))).toBeUndefined()
  expect(rhythmText(treeOf({ kind: 'rrule', rule: 'FREQ=DAILY' }))).toBeUndefined()
  expect(rhythmText(undefined)).toBeUndefined()
})

it('tells today and tomorrow by the clock of the zone the time is in, not by the clock of this machine', () => {
  const daily = cron('30 8 * * *')
  const today = next('2026-12-22T00:30:00Z', '2026-12-22T08:30:00')
  const tomorrow = next('2026-12-23T00:30:00Z', '2026-12-23T08:30:00')
  expect(on({ recurrence: daily, next: today })).toBe('每天 08:30 · 下一次今天')
  expect(on({ recurrence: daily, next: tomorrow })).toBe('每天 08:30 · 下一次明天')
  expect(on({ recurrence: daily, next: next('2026-12-28T00:30:00Z', '2026-12-28T08:30:00') })).toBe(
    '每天 08:30 · 下一次 12 月 28 日',
  )
  expect(on({ next: next('2026-12-25T08:00:00Z', '2026-12-25T16:00:00') })).toBe(
    '下一次 12 月 25 日 16:00',
  )
  expect(on({ next: next('2027-01-04T01:00:00Z', '2027-01-04T09:00:00') })).toBe(
    '下一次 2027 年 1 月 4 日 09:00',
  )
  const once = treeOf({ kind: 'once', localAt: '2026-12-22T17:00:00' })
  expect(on({ recurrence: once, next: next('2026-12-22T09:00:00Z', '2026-12-22T17:00:00') })).toBe(
    '一次 · 今天 17:00',
  )
})

it('says there is no next one, and nothing at all while it does not run', () => {
  expect(on({ recurrence: cron('30 8 * * *') })).toBe('每天 08:30 · 没有下一次')
  expect(on({})).toBe('没有下一次')
  expect(on({ control: 'paused' })).toBeUndefined()
  expect(on({ standing: 'blocked' })).toBeUndefined()
})
