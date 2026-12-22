export const RANGES = ['today', 'week', 'month', 'quarter'] as const
export type RangeChoice = (typeof RANGES)[number]

export const RANGE_LABELS: Readonly<Record<RangeChoice, string>> = {
  today: '今天',
  week: '7 天',
  month: '30 天',
  quarter: '90 天',
}

const DAYS: Readonly<Record<RangeChoice, number>> = { today: 1, week: 7, month: 30, quarter: 90 }

export type RangeWindow = Readonly<{ since: Date; before: Date; bucket: 'none' | 'hour' | 'day' }>

/** Whole local days ending with today, so that day and hour buckets start on the zone's boundaries. */
export function windowOf(choice: RangeChoice, now: Date): RangeWindow {
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  const since = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1 - DAYS[choice])
  return { since, before: tomorrow, bucket: choice === 'today' ? 'hour' : 'day' }
}

/** The stretch just before, only as long as the current one has run so far: against a whole day, a day half gone would
 * read as a drop every morning. */
export function beforeOf(choice: RangeChoice, now: Date): RangeWindow {
  const day = now.getDate() + 1 - DAYS[choice] * 2
  return {
    since: new Date(now.getFullYear(), now.getMonth(), day),
    before: new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate() - DAYS[choice],
      now.getHours() + 1,
    ),
    bucket: choice === 'today' ? 'hour' : 'day',
  }
}

const FIRST_RECORD = new Date(2020, 0, 1)
const HOUR = 3_600_000
const HOURLY_UP_TO = 48 * HOUR

export const wholeOf = (now: Date): RangeWindow => ({
  since: FIRST_RECORD,
  before: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
  bucket: 'none',
})

/** A session from its first record on: by the hour while it is short, else by the day. */
export function sinceFirst(first: Date, now: Date): RangeWindow {
  const hourly = now.getTime() - first.getTime() <= HOURLY_UP_TO
  const [year, month, day] = [first.getFullYear(), first.getMonth(), first.getDate()]
  return hourly
    ? {
        since: new Date(year, month, day, first.getHours()),
        before: new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1),
        bucket: 'hour',
      }
    : {
        since: new Date(year, month, day),
        before: new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1),
        bucket: 'day',
      }
}

const OFFSET = /^([+-])(\d{2}):(\d{2})$/u

/** The usage protocol takes IANA names only; a host may report its zone as a fixed offset instead. */
export function ianaZoneOf(resolved: string): string {
  const offset = OFFSET.exec(resolved)
  if (offset === null) return resolved
  const [, sign, hours, minutes] = offset
  const whole = Number(hours)
  if (minutes !== '00' || whole === 0) return 'UTC'
  if (sign === '+') return whole <= 14 ? `Etc/GMT-${whole}` : 'UTC'
  return whole <= 12 ? `Etc/GMT+${whole}` : 'UTC'
}
