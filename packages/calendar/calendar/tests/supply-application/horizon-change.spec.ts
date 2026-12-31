import {
  calendarIdSchema,
  instantSchema,
  type CalendarSnapshot,
} from '@omne-harness/calendar-contract'
import { describe, expect, it } from 'vitest'
import { calendarHorizonChangeAt } from '../../src/index.ts'
import { CALENDAR_SUPPLY_POLICY_VERSION } from '../../src/supply-application/index.ts'
import { context, world } from './fixture.ts'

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

describe('since when the coverage horizon has been in its class', () => {
  const horizonAt = async (
    calendarId: string,
    coverageEnd: string,
    observedAt: string,
    synthesizedAt = '2026-01-01T00:00:00.000Z',
  ) => {
    const w = world()
    w.setTime(observedAt)
    w.deps.repository.getSnapshot = async () => ({
      kind: 'ok',
      value: { coverageStart: '2026-01-01', coverageEnd, synthesizedAt } as CalendarSnapshot,
    })
    const read = await w.app().health(context, {
      calendarId: calendarIdSchema.parse(calendarId),
      policyVersion: CALENDAR_SUPPLY_POLICY_VERSION,
    })
    if (read.kind !== 'ok') throw new Error('the health must be readable')
    return { horizon: read.value.horizon, since: read.value.horizonSince }
  }
  it.each([
    ['jp-legal-holidays', '2027-12-31', 'warning', '2027-03-05T15:00:00.000Z'],
    ['jp-legal-holidays', '2027-12-31', 'critical', '2027-04-04T15:00:00.000Z'],
    ['cn-legal-holidays', '2027-12-31', 'warning', '2027-12-19T16:00:00.000Z'],
    // The floor itself is not critical in China: the line is crossed the day after the coverage ends.
    ['cn-legal-holidays', '2027-12-31', 'critical', '2027-12-31T16:00:00.000Z'],
    ['us-federal-holidays', '2028-12-31', 'warning', '2028-01-01T05:00:00.000Z'],
    ['us-federal-holidays', '2028-12-31', 'critical', '2028-07-04T04:00:00.000Z'],
  ])(
    'is the start of the day %s covered to %s became %s, however late it is read',
    async (calendarId, coverageEnd, horizon, since) => {
      const later = (hours: number) => new Date(Date.parse(since) + hours * 3_600_000).toISOString()
      for (const hours of [0, 1, 40, 24 * 9])
        expect(await horizonAt(calendarId, coverageEnd, later(hours))).toEqual({ horizon, since })
      expect((await horizonAt(calendarId, coverageEnd, later(-0.001))).horizon).not.toBe(horizon)
    },
  )
  it('is when the version was made, for a version made after the line was crossed', async () => {
    const made = '2027-03-08T09:00:00.000Z'
    expect(
      await horizonAt('jp-legal-holidays', '2027-12-31', '2027-03-20T00:00:00.000Z', made),
    ).toEqual({ horizon: 'warning', since: made })
  })
  it('is not told while the horizon is ok or unknown', async () => {
    const at = '2027-03-01T00:00:00.000Z'
    expect(await horizonAt('jp-legal-holidays', '2027-12-31', at)).toEqual({
      horizon: 'ok',
      since: null,
    })
    expect(await horizonAt('no-such-calendar', '2027-12-31', at)).toEqual({
      horizon: 'unknown',
      since: null,
    })
  })
})
