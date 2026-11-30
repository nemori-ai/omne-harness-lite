import type { Instant } from './values.ts'

export type LocalDay = Readonly<{ year: number; month: number; day: number; weekday: number }>

const formats = new Map<string, Intl.DateTimeFormat>()
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function formatOf(zone: string): Intl.DateTimeFormat {
  const known = formats.get(zone)
  if (known !== undefined) return known
  const made = new Intl.DateTimeFormat('en-US', {
    timeZone: zone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
    weekday: 'short',
  })
  formats.set(zone, made)
  return made
}

/** The wall clock of an instant in a zone: its day, its weekday (0 is Sunday) and its minute of the day. */
export function wallClock(ms: number, zone: string): LocalDay & Readonly<{ minute: number }> {
  const parts = Object.fromEntries(
    formatOf(zone)
      .formatToParts(new Date(ms))
      .map(part => [part.type, part.value]),
  )
  const number = (name: string) => Number(parts[name])
  return {
    year: number('year'),
    month: number('month'),
    day: number('day'),
    weekday: WEEKDAYS.indexOf(String(parts['weekday'])),
    minute: number('hour') * 60 + number('minute'),
  }
}

const offsetAt = (ms: number, zone: string): number => {
  const wall = wallClock(ms, zone)
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, 0, wall.minute)
  return asUtc - (ms - (ms % 60_000))
}

/** The instant a wall clock minute of a day in a zone names; in a gap it is the first instant after. */
export function instantAt(day: LocalDay, minute: number, zone: string): number {
  const naive = Date.UTC(day.year, day.month - 1, day.day, 0, minute)
  const first = naive - offsetAt(naive, zone)
  return naive - offsetAt(first, zone)
}

/** The local day `offset` days from the day of an instant in a zone. */
export function dayAround(ms: number, zone: string, offset: number): LocalDay {
  const wall = wallClock(ms, zone)
  const shifted = new Date(Date.UTC(wall.year, wall.month - 1, wall.day + offset))
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    weekday: shifted.getUTCDay(),
  }
}

export const minuteOf = (time: string): number => {
  const [hours = '0', minutes = '0'] = time.split(':')
  return Number(hours) * 60 + Number(minutes)
}

export const instantOf = (ms: number): Instant => new Date(ms).toISOString() as Instant
