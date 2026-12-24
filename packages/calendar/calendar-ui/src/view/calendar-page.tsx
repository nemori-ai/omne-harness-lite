import type { CalendarProtocol } from '@omne-harness/calendar-protocol'
import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  Button,
  FactList,
  FactRow,
  Field,
  InlineNotice,
  Input,
  LoadingIndicator,
  PageColumn,
  PageHeader,
  Section,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  ReadBlock,
} from '@omne-harness/ui-kit'
import { useEffect, useId, useRef, useState, type JSX } from 'react'
import { READING, readOnce, useReading, type Reading } from '../model/reading.ts'
import {
  calendarEnvironment,
  calendarLookup,
  calendarLookupAsk,
  calendarPage,
  calendarShipped,
} from '../parts.ts'
import { shown } from './shown.ts'
import { ShippedCalendars, type SupplyHealth } from './shipped-calendars.tsx'

type Client = ClientOf<CalendarProtocol>
type Operations = CalendarProtocol['operations']
type Succeeded<K extends keyof Operations> = Extract<
  Awaited<ReturnType<Client[K]>>,
  { outcome: 'succeeded' }
>['body']
type Environment = Succeeded<'read-environment'>
type Calendars = Succeeded<'list-calendars'>
type DayAnswer = Succeeded<'answer'>

const DAY_WORDS = { workingDay: '工作日', holiday: '节假日', nonWorkingDay: '休息日' } as const

type TitleOf = (calendar: string) => string

/** A calendar by the name the server gives it; one without a name is said by its zone, never by its identifier. */
export function titlesOf(
  calendars: readonly Readonly<{ calendar: string; title?: string; timezone: string }>[],
): TitleOf {
  const names = new Map(
    calendars.map(item => [item.calendar, item.title ?? `${item.timezone} 的一份日历`]),
  )
  return calendar => names.get(calendar) ?? '一份日历'
}

export type CalendarPageProps = Readonly<{ client: Client; tenant: string }>

export function CalendarPage({ client, tenant }: CalendarPageProps): JSX.Element {
  const id = readTenantText(tenant)
  return (
    <PageColumn className="calendar-page" {...calendarPage.props}>
      <PageHeader title="日历" description="要换日历或时区，去「设置」页。" />
      {id === undefined ? (
        <InlineNotice tone="danger">读不出当前账户，这一页打不开。重新登录再试。</InlineNotice>
      ) : (
        <CalendarFacts client={client} tenant={id} tenantText={tenant} />
      )}
    </PageColumn>
  )
}

function CalendarFacts({
  client,
  tenant,
  tenantText,
}: Readonly<{ client: Client; tenant: TenantId; tenantText: string }>): JSX.Element {
  const [environment, rereadEnvironment] = useReading<Environment>(tenantText, signal =>
    client['read-environment']({ tenant }, { signal }),
  )
  const [calendars, rereadCalendars] = useReading<Calendars>(tenantText, signal =>
    client['list-calendars']({ tenant }, { signal }),
  )
  const [health, rereadHealth] = useReading<SupplyHealth>(tenantText, signal =>
    client['read-supply-health']({ tenant }, { signal }),
  )
  const effective = environment.kind === 'read' ? environment.value.calendar : undefined
  const listed = calendars.kind === 'read' ? calendars.value.calendars : []
  const shipped = listed.map(item => item.calendar)
  const titleOf = titlesOf(listed)
  return (
    <>
      <Section id="calendar-environment" title="生效的日历" {...calendarEnvironment.props}>
        <ReadBlock read={shown(environment, () => UNAVAILABLE_CHOICE)} onRetry={rereadEnvironment}>
          {value => (
            <div className="calendar-in-force">
              <FactList aria-label="当前环境">
                <FactRow term="日历">{value.title ?? titleOf(value.calendar)}</FactRow>
                <FactRow term="时区">{value.timezone}</FactRow>
              </FactList>
              {value.version === null && (
                <InlineNotice tone="caution">这份日历现在没有可用的版本。</InlineNotice>
              )}
            </div>
          )}
        </ReadBlock>
      </Section>
      <Section id="calendar-lookup" title="查一天">
        <DayLookup
          client={client}
          tenant={tenant}
          calendars={shipped}
          titleOf={titleOf}
          key={tenantText}
        />
      </Section>
      {calendars.kind === 'read' && calendars.value.calendars.length === 0 ? null : (
        <Section id="calendar-shipped" title="可用的日历" {...calendarShipped.props}>
          <ReadBlock read={shown(calendars, () => '读不出日历清单。')} onRetry={rereadCalendars}>
            {value => (
              <ShippedCalendars
                calendars={value.calendars}
                health={health}
                rereadHealth={rereadHealth}
                effective={effective}
                titleOf={titleOf}
              />
            )}
          </ReadBlock>
        </Section>
      )}
    </>
  )
}

const EFFECTIVE = '::effective'
const UNAVAILABLE_CHOICE = '设置里选的日历现在不可用，去「设置」页换一份。'
const DATE_PROBLEM = '日期要写成「年-月-日」，而且这一天要存在。'

/** Whether a date as typed names a day that exists: four-digit year, month and day, each in range. */
export function isDay(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text)
  if (match === null) return false
  const [year, month, day] = match.slice(1).map(Number) as [number, number, number]
  const at = new Date(Date.UTC(year, month - 1, day))
  return at.getUTCFullYear() === year && at.getUTCMonth() === month - 1 && at.getUTCDate() === day
}

function DayLookup({
  client,
  tenant,
  calendars,
  titleOf,
}: Readonly<{
  client: Client
  tenant: TenantId
  calendars: readonly string[]
  titleOf: TitleOf
}>): JSX.Element {
  const id = useId()
  const [date, setDate] = useState('')
  const [calendar, setCalendar] = useState(EFFECTIVE)
  const [version, setVersion] = useState('')
  const [answer, setAnswer] = useState<Reading<DayAnswer> | undefined>(undefined)
  const [problem, setProblem] = useState<string | undefined>(undefined)
  const field = useRef<HTMLInputElement>(null)
  const result = useRef<HTMLDivElement>(null)
  const asking = answer?.kind === 'reading'
  const arrived = answer !== undefined && answer.kind !== 'reading'
  useEffect(() => {
    if (arrived) result.current?.scrollIntoView({ block: 'nearest' })
  }, [answer, arrived])
  const named =
    calendar === EFFECTIVE
      ? {}
      : { calendar, ...(version.trim() === '' ? {} : { version: version.trim() }) }
  const ask = async () => {
    const day = date.trim()
    if (!isDay(day)) {
      setAnswer(undefined)
      setProblem(DATE_PROBLEM)
      field.current?.focus()
      return
    }
    setProblem(undefined)
    setAnswer(READING)
    const reading = await readOnce<DayAnswer>(() =>
      client.answer({ tenant, question: { kind: 'day', date: day }, ...named }),
    )
    if (reading.kind === 'refused' && fieldProblem(reading.outcome, reading.body)) {
      setAnswer(undefined)
      setProblem(DATE_PROBLEM)
      field.current?.focus()
      return
    }
    setAnswer(reading)
  }
  const specific = calendar !== EFFECTIVE
  return (
    <div className="calendar-lookup" {...calendarLookup.props}>
      <form
        className="calendar-lookup-form"
        noValidate
        onSubmit={event => {
          event.preventDefault()
          void ask()
        }}
      >
        <Field id={`${id}-date`} label="日期">
          <Input
            ref={field}
            id={`${id}-date`}
            placeholder="年-月-日，例如 2026-10-10"
            value={date}
            aria-invalid={problem !== undefined}
            {...(problem === undefined ? {} : { 'aria-describedby': `${id}-problem` })}
            onChange={event => {
              setDate(event.target.value)
              setProblem(undefined)
            }}
          />
        </Field>
        <Field id={`${id}-calendar`} label="按哪份日历">
          <Select value={calendar} onValueChange={setCalendar}>
            <SelectTrigger id={`${id}-calendar`} size="sm">
              <SelectValue>{specific ? titleOf(calendar) : '生效的日历'}</SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={EFFECTIVE}>生效的日历</SelectItem>
              {calendars.map(item => (
                <SelectItem key={item} value={item}>
                  {titleOf(item)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Field>
        <div
          className="calendar-lookup-version"
          data-away={specific ? undefined : ''}
          inert={!specific}
        >
          <Field id={`${id}-version`} label="版本">
            <Input
              id={`${id}-version`}
              placeholder="不填用当前版本"
              value={version}
              onChange={event => setVersion(event.target.value)}
            />
          </Field>
        </div>
        <Button type="submit" disabled={date.trim() === '' || asking} {...calendarLookupAsk.props}>
          {asking && <LoadingIndicator size="sm" />}查
        </Button>
      </form>
      {problem === undefined ? null : (
        <p id={`${id}-problem`} className="calendar-lookup-problem">
          {problem}
        </p>
      )}
      <div ref={result} className="calendar-lookup-result">
        {answer?.kind === 'read' && <DayResult answer={answer.value} titleOf={titleOf} />}
        {(answer?.kind === 'refused' || answer?.kind === 'unreadable') && (
          <ReadBlock read={shown(answer, dayRefusal)} onRetry={() => void ask()} />
        )}
      </div>
    </div>
  )
}

/** A refusal that is about the date as typed, said on the field rather than under the form. */
function fieldProblem(outcome: string, body: unknown): boolean {
  return outcome === 'invalid' && (body as { reason?: string } | undefined)?.reason !== 'timezone'
}

function dayRefusal(outcome: string, body: unknown): string {
  const reason = (body as { reason?: string } | undefined)?.reason
  if (outcome === 'invalid')
    return reason === 'timezone' ? '设置里的时区不对，去「设置」页改。' : DATE_PROBLEM
  if (reason === 'coverage') return '所选的日历（或版本）没有这一天的数据。'
  if (reason === 'environment') return UNAVAILABLE_CHOICE
  return '当前日历答不了这个问题。'
}

function DayResult({
  answer,
  titleOf,
}: Readonly<{ answer: DayAnswer; titleOf: TitleOf }>): JSX.Element {
  const result = answer.result
  return (
    <FactList aria-label="这一天">
      {result.kind === 'day' && (
        <FactRow term={result.date}>
          {DAY_WORDS[result.classification]}
          {result.adjusted && '（调休）'}
        </FactRow>
      )}
      <FactRow term="日历">{answer.title ?? titleOf(answer.calendar)}</FactRow>
    </FactList>
  )
}
