import { parseInstant, type Instant } from '@omne-harness/utc-instant'

export type SnoozeTime = Readonly<{ label: string; at: number }>

const HOUR = 3_600_000
const MONDAY = 1

function nineOn(now: number, days: number): number {
  const day = new Date(now)
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days, 9).getTime()
}

/** The times offered for putting a notification off, in this machine's time zone. */
export function snoozeTimes(now: number): readonly SnoozeTime[] {
  const weekday = new Date(now).getDay()
  const toMonday = ((MONDAY - weekday + 6) % 7) + 1
  return [
    { label: '1 小时后', at: now + HOUR },
    { label: '3 小时后', at: now + 3 * HOUR },
    { label: '明天上午 9 点', at: nineOn(now, 1) },
    { label: '下周一上午 9 点', at: nineOn(now, toMonday) },
  ]
}

export const wallNow = (): number =>
  /* wall-clock: observation-time -- what is put off is hidden until this person's now */ Date.now()

export function instantAt(at: number): Instant {
  const parsed = parseInstant(new Date(at).toISOString())
  if (!parsed.ok) throw new RangeError(`not a time: ${String(at)}`)
  return parsed.value
}
