import { encodeInstant } from '@omne-harness/utc-instant'
import { describe, expect, it } from 'vitest'
import { instantAt, snoozeTimes } from '../src/model/snooze-times.ts'

const local = (day: number, hour: number, minute = 0) =>
  new Date(2026, 10, day, hour, minute).getTime()

describe('the times a notification can be put off to', () => {
  it.each([
    ['a Monday afternoon', local(30, 14, 5), local(1 + 30, 9), local(30 + 7, 9)],
    ['a Sunday night', local(29, 23, 30), local(30, 9), local(30, 9)],
    ['a Saturday morning', local(28, 8), local(29, 9), local(30, 9)],
    ['a Wednesday at nine', local(25, 9), local(26, 9), local(30, 9)],
    ['the last day of the month', local(30, 7), local(31, 9), local(37, 9)],
  ])('from %s', (_, now, tomorrow, monday) => {
    expect(snoozeTimes(now)).toEqual([
      { label: '1 小时后', at: now + 3_600_000 },
      { label: '3 小时后', at: now + 10_800_000 },
      { label: '明天上午 9 点', at: tomorrow },
      { label: '下周一上午 9 点', at: monday },
    ])
  })

  it('names a time as the instant the protocol carries', () => {
    expect(encodeInstant(instantAt(Date.parse('2026-11-18T09:00:00.000Z')))).toBe(
      '2026-11-18T09:00:00.000Z',
    )
  })
})
