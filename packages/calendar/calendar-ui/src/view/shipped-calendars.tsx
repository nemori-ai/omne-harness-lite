import type { CalendarProtocol } from '@omne-harness/calendar-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  Disclosure,
  FactList,
  FactRow,
  LoadingState,
  SettingRow,
  StateWord,
  StatusPill,
  type StateLabel,
  ReadBlock,
} from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import type { Reading } from '../model/reading.ts'
import { calendarShippedItem } from '../parts.ts'
import { shown } from './shown.ts'

type Client = ClientOf<CalendarProtocol>
type Succeeded<K extends keyof CalendarProtocol['operations']> = Extract<
  Awaited<ReturnType<Client[K]>>,
  { outcome: 'succeeded' }
>['body']
type Calendars = Succeeded<'list-calendars'>['calendars']
export type SupplyHealth = Succeeded<'read-supply-health'>
type Calendar = Calendars[number]
type Health = SupplyHealth['calendars'][number]

/** The one word at the row end: the most urgent standing, from the state word table; none when all is well, and
 * none while nothing has been checked yet. */
function wordOf(item: Health): StateLabel | undefined {
  if (item.supply === 'failed') return 'failed'
  if (item.horizon === 'critical' || item.horizon === 'warning') return 'attention'
  if (item.supply === 'pending') return 'queued'
  return undefined
}

const dayText = (day: string): string => {
  const [year, month, date] = day.split('-').map(Number)
  return `${String(year)} 年 ${String(month)} 月 ${String(date)} 日`
}

function hintOf(calendar: Calendar, item: Health | undefined): string {
  const late =
    item !== undefined &&
    (item.horizon === 'warning' || item.horizon === 'critical') &&
    item.remainingCoverageDays !== null
      ? `，还剩 ${item.remainingCoverageDays} 天`
      : ''
  const coverage =
    calendar.version === null
      ? '没有可用的版本'
      : calendar.coverageEnd === null
        ? '还没有数据'
        : `覆盖到 ${dayText(calendar.coverageEnd)}${late}`
  return `${calendar.timezone} · ${coverage}`
}

type Fact = readonly [term: string, value: string, original?: string]

const CAUGHT: readonly (readonly [RegExp, string])[] = [
  [/fetch failed|ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|network/i, '连不上来源'],
  [/timed? ?out|ETIMEDOUT|abort/i, '来源没有及时答复'],
]

/** A source's own reason in a person's words; one it cannot say plainly is 「取不到」, the source's words kept for the
 * tooltip. */
export function sourceReason(reason: string | null): Readonly<{ text: string; original?: string }> {
  if (reason === null) return { text: '没有给出原因' }
  const status = /\b(?:HTTP|status)\D{0,3}(\d{3})\b/i.exec(reason)
  if (status !== null) return { text: `来源答了 ${status[1]}`, original: reason }
  const caught = CAUGHT.find(([pattern]) => pattern.test(reason))
  return { text: caught?.[1] ?? '取不到', original: reason }
}

/** Which sources failed, by what each gives (never its identifier), and why, and how many runs failed in a row once that is more than one. */
function factsOf(item: Health): readonly Fact[] {
  return [
    ...item.sources
      .filter(source => source.observation === 'failed')
      .map(source => {
        const said = sourceReason(source.reason)
        const term = source.title ?? '一个来源'
        const fact: Fact =
          said.original === undefined ? [term, said.text] : [term, said.text, said.original]
        return fact
      }),
    ...(item.consecutiveFailures > 1
      ? [['连续失败', `${item.consecutiveFailures} 次`] as const]
      : []),
  ]
}

function CalendarRow({
  calendar,
  health,
  effective,
  title,
}: Readonly<{
  calendar: Calendar
  health: Health | undefined
  effective: boolean
  title: string
}>): JSX.Element {
  const word = health === undefined ? undefined : wordOf(health)
  const facts = health === undefined ? [] : factsOf(health)
  return (
    <SettingRow
      {...calendarShippedItem.props}
      label={
        <span className="calendar-name">
          {title}
          {effective && <StatusPill tone="neutral">生效</StatusPill>}
        </span>
      }
      hint={hintOf(calendar, health)}
      notice={
        facts.length === 0 ? undefined : (
          <Disclosure label={word === 'failed' ? '为什么失败' : '说明'}>
            <FactList aria-label={`${title}的来源`}>
              {facts.map(([term, value, original], at) => (
                <FactRow key={at} term={term}>
                  {original === undefined ? value : <span title={original}>{value}</span>}
                </FactRow>
              ))}
            </FactList>
          </Disclosure>
        )
      }
    >
      {word === undefined ? undefined : <StateWord state={word} />}
    </SettingRow>
  )
}

/** One setting row per shipped calendar; the supply health joins the rows and is read on its own. */
export function ShippedCalendars({
  calendars,
  health,
  rereadHealth,
  effective,
  titleOf,
}: Readonly<{
  calendars: Calendars
  health: Reading<SupplyHealth>
  rereadHealth: () => void
  effective: string | undefined
  titleOf: (calendar: string) => string
}>): JSX.Element {
  const standing = new Map(
    health.kind === 'read' ? health.value.calendars.map(item => [item.calendar, item]) : [],
  )
  return (
    <div className="calendar-shipped">
      {calendars.length > 1 &&
      calendars.every(calendar => standing.get(calendar.calendar)?.supply === 'failed') ? (
        <p className="calendar-supply">都没取到官方的新安排，已有的日期照常能算。</p>
      ) : null}
      <div>
        {calendars.map(calendar => (
          <CalendarRow
            key={calendar.calendar}
            calendar={calendar}
            health={standing.get(calendar.calendar)}
            effective={calendar.calendar === effective}
            title={titleOf(calendar.calendar)}
          />
        ))}
      </div>
      {health.kind === 'reading' && <LoadingState label="读取中" />}
      {(health.kind === 'refused' || health.kind === 'unreadable') && (
        <ReadBlock
          read={shown(health, () => '读不出各份日历的更新情况。')}
          onRetry={rereadHealth}
        />
      )}
    </div>
  )
}
