import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { Button, InlineNotice, Section, ReadBlock } from '@omne-harness/ui-kit'
import { encodeInstant, type Instant } from '@omne-harness/utc-instant'
import { useEffect, useRef, useState, type CSSProperties, type JSX } from 'react'
import {
  blockedText,
  directFact,
  jobWord,
  lapseText,
  slotFact,
  slotWord,
  type HistoryRow,
} from '../model/jobs.ts'
import { READING, readOnce, useReading, type Answer, type Reading } from '../model/reading.ts'
import {
  localText,
  noTimeText,
  unplannedText,
  type ScheduleCard,
  type Succeeded,
} from '../model/words.ts'
import { dueText } from '../model/features.ts'
import { refusalText } from '../model/writes.ts'
import { scheduleHappened, scheduleRun, scheduleUpcoming } from '../parts.ts'
import { laterPage, shown } from './shown.ts'
import type { OpenedJob } from './job-detail.tsx'
import { JobWord } from './job-word.tsx'
import { ReadOnEnd } from './read-on-end.tsx'

type Client = ClientOf<ScheduleProtocol>
type Preview = Succeeded<'preview'>
type Page = Succeeded<'list-jobs'>

const PAGE_LIMIT = 20
const msOf = (at: Instant) => Date.parse(encodeInstant(at))

/** Reads again each time the server says the tenant's Jobs may have changed; one that ends is opened again after a pause. */
export function useJobChanges(client: Client, tenant: TenantId, changed: () => void): void {
  const latest = useRef(changed)
  latest.current = changed
  useEffect(() => {
    const observe = (client as { observe?: Record<string, unknown> }).observe?.['observe-jobs']
    if (typeof observe !== 'function') return
    const abort = new AbortController()
    const { signal } = abort
    const follow = async (): Promise<boolean> => {
      let heard = false
      const frames = (observe as Client['observe']['observe-jobs'])({ tenant }, { signal })
      for (let next = await frames.next(); next.done !== true; next = await frames.next()) {
        if (signal.aborted) return heard
        heard = true
        latest.current()
      }
      return heard
    }
    void (async () => {
      for (let attempt = 0; !signal.aborted; attempt += 1) {
        if (await follow().catch(() => false)) attempt = 0
        if (signal.aborted) return
        await pause(REOPEN_MS[Math.min(attempt, REOPEN_MS.length - 1)] ?? 0, signal)
      }
    })()
    return () => abort.abort()
  }, [client, tenant])
}

const REOPEN_MS = [500, 1_000, 2_000, 5_000, 10_000] as const
const pause = (ms: number, signal: AbortSignal): Promise<void> =>
  new Promise(resolve => {
    const end = (): void => {
      clearTimeout(timer)
      signal.removeEventListener('abort', end)
      resolve()
    }
    const timer = setTimeout(end, ms)
    signal.addEventListener('abort', end, { once: true })
  })

export type RunsProps = Readonly<{
  client: Client
  tenant: TenantId
  schedule: string
  preview: Reading<Preview>
  rereadPreview: () => void
  reasons: readonly string[] | undefined
  /** The control of the schedule once its record is read: one not in effect has no planned times. */
  control: ScheduleCard['control'] | undefined
  staggerMs?: number
  count: number
  round: number
  onOpen: (row: OpenedJob) => void
}>

/** The latest slot among the rows read: the dispatcher has disposed every time up to it, so none of them is still planned. */
function disposedUntil(first: Reading<Page>): number | undefined {
  if (first.kind !== 'read') return undefined
  const slot = first.value.items.find(row => row.kind === 'slot')
  return slot === undefined ? undefined : Date.parse(encodeInstant(slot.at))
}

const stillPlanned = (preview: Preview, until: number | undefined): Preview =>
  until === undefined
    ? preview
    : {
        ...preview,
        upcoming: preview.upcoming.filter(item => Date.parse(encodeInstant(item.at)) > until),
      }

const stillTaken = (preview: Preview): Preview =>
  preview.remainingJobs === undefined || preview.remainingJobs === null
    ? preview
    : { ...preview, upcoming: preview.upcoming.slice(0, preview.remainingJobs) }

/** The runs of one schedule: a blocked notice, the next times, what happened; a part with nothing in it is not drawn. */
export function ScheduleRuns(props: RunsProps): JSX.Element | null {
  const { client, tenant, schedule, round, preview, rereadPreview, reasons, control, count } = props
  const readPage: ReadPage = (cursor, signal) =>
    client['list-jobs'](
      { tenant, schedule, cursor, limit: PAGE_LIMIT },
      signal === undefined ? {} : { signal },
    )
  const [first, reread] = useReading<Page>(schedule, signal => readPage(null, signal), round)
  const until = disposedUntil(first)
  const unplanned = control === undefined ? undefined : unplannedText(control)
  const room: CSSProperties =
    preview.kind === 'reading'
      ? { minBlockSize: `calc(${count} * (1lh + var(--spacing)) - var(--spacing))` }
      : {}
  const blocked = reasons !== undefined && reasons.length > 0
  const noUpcoming =
    unplanned === undefined &&
    preview.kind === 'read' &&
    preview.value.complete &&
    stillTaken(stillPlanned(preview.value, until)).upcoming.length === 0
  const noneHappened = first.kind === 'read' && first.value.items.length === 0
  if (!blocked && noUpcoming && noneHappened) return null
  return (
    <Section id="schedule-runs" title="执行">
      {reasons !== undefined && reasons.length > 0 && (
        <InlineNotice tone="caution">{blockedText(reasons)}</InlineNotice>
      )}
      {noUpcoming ? null : (
        <>
          <h3 className="schedule-runs-heading">接下来</h3>
          {unplanned === undefined ? (
            <div style={room}>
              <ReadBlock read={shown(preview, previewRefusal)} onRetry={rereadPreview}>
                {value => <UpcomingList preview={stillTaken(stillPlanned(value, until))} />}
              </ReadBlock>
            </div>
          ) : (
            <p className="schedule-note">{unplanned}</p>
          )}
        </>
      )}
      {noneHappened ? null : (
        <>
          <h3 className="schedule-runs-heading">已发生</h3>
          <Happened
            first={first}
            reread={reread}
            readPage={readPage}
            onOpen={props.onOpen}
            staggerMs={props.staggerMs ?? 0}
          />
        </>
      )}
    </Section>
  )
}

const previewRefusal = (outcome: string, body: unknown): string =>
  refusalText(outcome, body, '接下来几次现在算不出。').text

/** The calendar whose working days the times follow, said once by its name; none, or several, says nothing. */
function workingDaysText(preview: Preview): string | undefined {
  const titles = new Set(preview.upcoming.flatMap(item => item.calendarTitle ?? []))
  const [title] = titles
  return titles.size === 1 ? `工作日按${title}算。` : undefined
}

function UpcomingList({ preview }: Readonly<{ preview: Preview }>): JSX.Element {
  if (preview.upcoming.length === 0)
    return <p className="schedule-note">{noTimeText(preview.complete)}</p>
  const workingDays = workingDaysText(preview)
  return (
    <>
      <ol className="schedule-upcoming" aria-label="时间表" {...scheduleUpcoming.props}>
        {preview.upcoming.map(item => {
          const due =
            item.dueAt === undefined ? undefined : dueText(msOf(item.dueAt) - msOf(item.at))
          return (
            <li key={encodeInstant(item.at)}>
              {localText(item.local)}
              {due === undefined ? null : <span className="schedule-run-fact">{due}</span>}
            </li>
          )
        })}
      </ol>
      {workingDays === undefined ? null : <p className="schedule-note">{workingDays}</p>}
      {!preview.complete && <p className="schedule-note">只列出了能确定的几次。</p>}
    </>
  )
}

/** What happened, newest first: the first page on open and on each change, earlier ones once the end is in view. */
function Happened({
  first,
  reread,
  readPage,
  onOpen,
  staggerMs,
}: Readonly<{
  first: Reading<Page>
  reread: () => void
  readPage: ReadPage
  onOpen: RunsProps['onOpen']
  staggerMs: number
}>): JSX.Element {
  const earlier = useEarlier(readPage, first)
  return (
    <ReadBlock read={shown(first, () => '看不到这条日程。')} onRetry={reread}>
      {page => {
        const pages = [page, ...earlier.pages]
        const items = pages.flatMap(each => each.items)
        const { tail } = earlier
        return (
          <>
            <ol className="schedule-happened" aria-label="已发生" {...scheduleHappened.props}>
              {items.map(row => (
                <RunRow key={row.row} row={row} onOpen={onOpen} staggerMs={staggerMs} />
              ))}
            </ol>
            {tail === undefined ? (
              <ReadOnEnd next={pages.at(-1)?.next ?? null} onEnd={earlier.ask} />
            ) : (
              <ReadBlock
                {...laterPage(
                  tail.reading,
                  () => '看不到这条日程。',
                  () => earlier.ask(tail.cursor),
                  reread,
                )}
              >
                {() => null}
              </ReadBlock>
            )}
          </>
        )
      }}
    </ReadBlock>
  )
}

type ReadPage = (cursor: string | null, signal?: AbortSignal) => Promise<Answer>
type Tail = Readonly<{ cursor: string; reading: Reading<Page> }>

function useEarlier(readPage: ReadPage, first: Reading<Page>) {
  const [pages, setPages] = useState<readonly Page[]>([])
  const [tail, setTail] = useState<Tail | undefined>(undefined)
  const generation = useRef(0)
  useEffect(() => {
    generation.current += 1
    setPages([])
    setTail(undefined)
  }, [first])
  const ask = (cursor: string): void => {
    const asked = generation.current
    setTail({ cursor, reading: READING })
    void readOnce<Page>(() => readPage(cursor)).then(reading => {
      if (asked !== generation.current) return
      if (reading.kind !== 'read') return setTail({ cursor, reading })
      setPages(list => [...list, reading.value])
      setTail(undefined)
    })
  }
  return { pages, tail, ask }
}

function RunRow({
  row,
  onOpen,
  staggerMs,
}: Readonly<{
  row: HistoryRow
  onOpen: (row: OpenedJob) => void
  staggerMs: number
}>): JSX.Element {
  if (row.kind === 'lapse')
    return (
      <li className="schedule-run" {...scheduleRun.props}>
        <span className="schedule-run-fact">{lapseText(row)}</span>
      </li>
    )
  const now = Date.now()
  const shown =
    row.kind === 'direct'
      ? { time: '直接发起', word: jobWord(row.job), fact: directFact(row, now), local: null }
      : {
          time: localText(row.local),
          word: slotWord(row),
          fact: [dueText(staggerMs), slotFact(row, now)].filter(part => part).join(' · '),
          local: row.local,
        }
  const body = (
    <>
      <span className="schedule-run-time">{shown.time}</span>
      {shown.word === undefined ? null : <JobWord word={shown.word} />}
      <span className="schedule-run-fact">{shown.fact}</span>
    </>
  )
  const { job } = row
  return (
    <li className="schedule-run" {...scheduleRun.props}>
      {job === null ? (
        body
      ) : (
        <Button
          variant="ghost"
          className="schedule-run-open"
          onClick={() => onOpen({ job: job.job, local: shown.local })}
        >
          {body}
        </Button>
      )}
    </li>
  )
}
