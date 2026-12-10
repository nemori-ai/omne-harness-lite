import { calendarIdSchema, instantSchema } from '@omne-harness/calendar-contract'
import { describe, expect, it } from 'vitest'
import { calendarHorizonChangeAt } from '../../src/index.ts'

const at = instantSchema.parse('2026-06-10T15:30:00.000Z')
const read = (calendarId: string, remainingCoverageDays: number | null) =>
  calendarHorizonChangeAt({
    calendarId: calendarIdSchema.parse(calendarId),
    observedAt: at,
    remainingCoverageDays,
  })

describe('when the coverage horizon of a calendar next changes class', () => {
  it('is the start, in the zone of the calendar, of the first day the remaining days reach a floor', () => {
    // Japan: warning at 300 days and fewer, critical at 270 and fewer; 2026-06-11 00:30 in Tokyo.
    expect(read('jp-legal-holidays', 305)).toBe('2026-06-15T15:00:00.000Z')
    expect(read('jp-legal-holidays', 301)).toBe('2026-06-11T15:00:00.000Z')
    expect(read('jp-legal-holidays', 300)).toBe('2026-07-10T15:00:00.000Z')
    expect(read('jp-legal-holidays', 271)).toBe('2026-06-11T15:00:00.000Z')
  })
  it('follows whether the critical floor itself is critical', () => {
    // China: warning at 11 days and fewer; critical only below 0, which is the day after the coverage ends.
    // 2026-06-10 23:30 in Shanghai.
    expect(read('cn-legal-holidays', 12)).toBe('2026-06-10T16:00:00.000Z')
    expect(read('cn-legal-holidays', 1)).toBe('2026-06-11T16:00:00.000Z')
    expect(read('cn-legal-holidays', 0)).toBe('2026-06-10T16:00:00.000Z')
  })
  it('is never once the horizon is critical, and unknown when the days or the calendar are', () => {
    expect(read('jp-legal-holidays', 270)).toBeNull()
    expect(read('cn-legal-holidays', -1)).toBeNull()
    expect(read('jp-legal-holidays', null)).toBeNull()
    expect(read('no-such-calendar', 400)).toBeNull()
  })
})
