import { encodeInstant } from '@omne-harness/utc-instant'
import { whenOf, type Filled } from './form.ts'
import { plainOf } from './jobs.ts'
import type { ScheduleCard } from './words.ts'

const DAY_MS = 86_400_000

/** The day a time falls on, as said on the day it is there: 今天, 明天, or the date. */
function dayText(next: NonNullable<ScheduleCard['next']>, now: number): string {
  const there = Date.parse(`${next.local}Z`)
  const ahead = there - Date.parse(encodeInstant(next.at))
  const today = Math.floor((now + ahead) / DAY_MS)
  const away = Math.floor(there / DAY_MS) - today
  if (away === 0) return '今天'
  if (away === 1) return '明天'
  const [year, month, date] = next.local.slice(0, 10).split('-').map(Number)
  const thisYear = new Date(today * DAY_MS).getUTCFullYear()
  return `${year === thisYear ? '' : `${String(year)} 年 `}${String(month)} 月 ${String(date)} 日`
}

/** How often it runs, with the time of day where one says it all; undefined for a rule that has no plain saying. */
export function rhythmOf(when: Pick<Filled, 'when' | 'time' | 'weekdays'>): string | undefined {
  switch (when.when) {
    case 'once':
      return '一次'
    case 'daily':
      return `每天 ${when.time}`
    case 'weekly':
      return `每周${when.weekdays.map(day => '一二三四五六日'[day - 1]).join('、')} ${when.time}`
    case 'cron':
      return undefined
  }
}

export function rhythmText(recurrence: ScheduleCard['recurrence']): string | undefined {
  const plain = recurrence === undefined ? undefined : plainOf(recurrence)
  if (typeof plain !== 'object' || plain === null) return undefined
  const when = whenOf(plain as Readonly<Record<string, unknown>>)
  return when === undefined ? undefined : rhythmOf(when)
}

/** The line under a schedule's name while it is in effect: how often, then the next time. */
export function planText(
  schedule: Pick<ScheduleCard, 'control' | 'standing' | 'next' | 'recurrence'>,
  now: number,
): string | undefined {
  if (schedule.control !== 'active' || schedule.standing !== 'ready') return undefined
  const rhythm = rhythmText(schedule.recurrence)
  if (schedule.next === null) return [rhythm, '没有下一次'].filter(Boolean).join(' · ')
  const day = dayText(schedule.next, now)
  const time = schedule.next.local.slice(11, 16)
  if (rhythm === '一次') return `一次 · ${day} ${time}`
  if (rhythm === undefined) return `下一次 ${day} ${time}`
  return `${rhythm} · 下一次${/^\d/u.test(day) ? ' ' : ''}${day}`
}
