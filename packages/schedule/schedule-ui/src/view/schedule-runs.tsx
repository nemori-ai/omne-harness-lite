import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { Button, InlineNotice, Section, ReadBlock } from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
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
  calendarText,
  localText,
  sameBasis,
  unplannedText,
  type ScheduleCard,
  type Succeeded,
  type Upcoming,
} from '../model/words.ts'
import { scheduleHappened, scheduleRun, scheduleUpcoming } from '../parts.ts'
import { shown } from './shown.ts'
import type { OpenedJob } from './job-detail.tsx'
import { JobWord } from './job-word.tsx'
import { ReadOnEnd } from './read-on-end.tsx'

type Client = ClientOf<ScheduleProtocol>
type Preview = Succeeded<'preview'>
type Page = Succeeded<'list-jobs'>

const PAGE_LIMIT = 20

/** Reads again each time the server says the tenant's Jobs may have changed; nothing when it cannot observe. */
export function useJobChanges(client: Client, tenant: TenantId, changed: () => void): void {
  const latest = useRef(changed)
  latest.current = changed
  useEffect(() => {
    const observe = (client as { observe?: Record<string, unknown> }).observe?.['observe-jobs']
    if (typeof observe !== 'function') return
    const abort = new AbortController()
    const frames = (observe as Client['observe']['observe-jobs'])(
      { tenant },
      { signal: abort.signal },
    )
    void (async () => {
      try {
        for (;;) {
          const next = await frames.next()
          if (next.done === true || abort.signal.aborted) return
          latest.current()
        }
      } catch {
        return
      }
    })()
    return () => abort.abort()
  }, [client, tenant])
}

export type RunsProps = Readonly<{
  client: Client
  tenant: TenantId
  schedule: string
  preview: Reading<Preview>
  rereadPreview: () => void
  reasons: readonly string[] | undefined
  /** The control of the schedule once its record is read: one not in effect has no planned times. */
  control: ScheduleCard['control'] | undefined
  blocked: Upcoming | undefined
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

/** At most as many times as the schedule still takes Jobs: the earliest ones. */
const stillTaken = (preview: Preview): Preview =>
  preview.remainingJobs === undefined || preview.remainingJobs === null
    ? preview
    : { ...preview, upcoming: preview.upcoming.slice(0, preview.remainingJobs) }

/** The runs of one schedule: a notice when it is blocked, the next times as planned, then what happened, newest first.
 * The two are read apart, so a time the runs already show is left out of the planned ones. */
export function ScheduleRuns(props: RunsProps): JSX.Element {
  const { client, tenant, schedule, round, preview, rereadPreview, reasons, control, count } = props
  const readPage: ReadPage = (cursor, signal) =>
    client['list-jobs'](
      { tenant, schedule, cursor, limit: PAGE_LIMIT },
      signal === undefined ? {} : { signal },
    )
  const [first, reread] = useReading<Page>(schedule, signal => readPage(null, signal), round)
  const until = disposedUntil(first)
  const unplanned = control === undefined ? undefined : unplannedText(control)
  const basis = preview.kind === 'read' ? preview.value.upcoming[0] : undefined
  const basisText = basis === undefined ? undefined : calendarText(basis)
  const room: CSSProperties =
    preview.kind === 'reading'
      ? { minBlockSize: `calc(${count} * (1lh + var(--spacing)) - var(--spacing))` }
      : {}
  return (
    <Section id="schedule-runs" title="执行">
      {reasons !== undefined && reasons.length > 0 && (
        <InlineNotice tone="caution">{blockedText(reasons)}</InlineNotice>
      )}
      <h3 className="schedule-runs-heading">
        接下来
        {unplanned === undefined && (
          <span className="schedule-runs-aside">
            {basisText === undefined ? '' : `按 ${basisText}；`}到点时按当时的定义重新核
          </span>
        )}
      </h3>
      {unplanned === undefined ? (
        <div style={room}>
          <ReadBlock read={shown(preview, previewRefusal)} onRetry={rereadPreview}>
            {value => <UpcomingList preview={stillTaken(stillPlanned(value, until))} />}
          </ReadBlock>
        </div>
      ) : (
        <p className="schedule-note">{unplanned}</p>
      )}
      <h3 className="schedule-runs-heading">已发生</h3>
      <Happened {...props} first={first} reread={reread} readPage={readPage} />
    </Section>
  )
}

function previewRefusal(outcome: string): string {
  if (outcome === 'not-visible') return '看不到这条日程。'
  if (outcome === 'unsupported') return '当前日历答不了接下来几次。'
  return '服务端不认这次预览请求。'
}

function Time({ item, basis }: Readonly<{ item: Upcoming; basis: Upcoming }>): JSX.Element {
  const calendar = sameBasis(item, basis) ? undefined : calendarText(item)
  return (
    <>
      {localText(item.local)}
      {calendar !== undefined && <span className="schedule-calendar">（{calendar}）</span>}
    </>
  )
}

function UpcomingList({ preview }: Readonly<{ preview: Preview }>): JSX.Element {
  const [basis] = preview.upcoming
  if (basis === undefined) return <p className="schedule-note">没有接下来的时间。</p>
  return (
    <>
      <ol className="schedule-upcoming" aria-label="时间表" {...scheduleUpcoming.props}>
        {preview.upcoming.map(item => (
          <li key={encodeInstant(item.at)}>
            <Time item={item} basis={basis} />
            <span className="schedule-run-word">计划中</span>
          </li>
        ))}
      </ol>
      {!preview.complete && <p className="schedule-note">只列出了能确定的几次。</p>}
    </>
  )
}

/** What happened, newest first: the first page on open and on each change, earlier ones once the end is in view. */
function Happened({
  first,
  reread,
  readPage,
  blocked,
  onOpen,
}: Pick<RunsProps, 'blocked' | 'onOpen'> &
  Readonly<{ first: Reading<Page>; reread: () => void; readPage: ReadPage }>): JSX.Element {
  const earlier = useEarlier(readPage, first)
  return (
    <ReadBlock read={shown(first, () => '看不到这条日程。')} onRetry={reread}>
      {page => {
        const pages = [page, ...earlier.pages]
        const items = pages.flatMap(each => each.items)
        if (items.length === 0) return <p className="schedule-note">{quietText(blocked)}</p>
        const { tail } = earlier
        return (
          <>
            <ol className="schedule-happened" aria-label="已发生" {...scheduleHappened.props}>
              {items.map(row => (
                <RunRow key={row.row} row={row} onOpen={onOpen} />
              ))}
            </ol>
            {tail === undefined ? (
              <ReadOnEnd next={pages.at(-1)?.next ?? null} onEnd={earlier.ask} />
            ) : (
              <ReadBlock
                read={shown(tail.reading, () => '看不到这条日程。')}
                onRetry={() => earlier.ask(tail.cursor)}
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

function quietText(blocked: Upcoming | undefined): string {
  if (blocked === undefined) return '还没有到点。'
  return `${localText(blocked.local)} 这一次受阻；接上之后，受阻的这一段按漏过处理。`
}

function RunRow({
  row,
  onOpen,
}: Readonly<{ row: HistoryRow; onOpen: (row: OpenedJob) => void }>): JSX.Element {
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
          fact: slotFact(row, now),
          local: row.local,
        }
  const body = (
    <>
      <span className="schedule-run-time">{shown.time}</span>
      <JobWord word={shown.word} />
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
