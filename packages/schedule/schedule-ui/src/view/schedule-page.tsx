import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  EmptyState,
  IconButton,
  InlineNotice,
  ListReadingDirectory,
  ListReadingMain,
  ListReadingPage,
  ListReadingRow,
  ListReadingWorkspace,
  ReadingState,
  RetryIcon,
  Segmented,
  TimeIcon,
  ReadBlock,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { readOnce, useReading, type Answer } from '../model/reading.ts'
import type { SessionTitlesReader } from '../model/session-titles.ts'
import { useShownAgain } from './shown-again.ts'
import {
  nextText,
  scheduleName,
  stateNote,
  type ScheduleCard,
  type Succeeded,
} from '../model/words.ts'
import { shown } from './shown.ts'
import { ReadOnEnd } from './read-on-end.tsx'
import { JobDetailView, type JobDetailProps } from './job-detail.tsx'
import type { JobDetail } from '../model/jobs.ts'
import { ScheduleDetailView, type Picked } from './schedule-detail.tsx'
import { useJobChanges } from './schedule-runs.tsx'
import {
  scheduleFilter,
  scheduleList,
  scheduleListRow,
  schedulePage,
  scheduleReading,
  scheduleRefresh,
} from '../parts.ts'

type Client = ClientOf<ScheduleProtocol>
type Page = Succeeded<'list-schedules'>
type Span = 'current' | 'all'
type ReadPage = (cursor: string | null, signal: AbortSignal) => Promise<Answer>

const PAGE_LIMIT = 50
const TITLE = '日程'
const DESCRIPTION = '要建或改日程，在会话里告诉 agent。'
const NONE_YET = '还没有日程'
const NONE_CURRENT = '没有当前的日程；已结束的在「全部，含已结束的」里。'
const ENDED: ReadonlySet<ScheduleCard['control']> = new Set([
  'stopped',
  'exhausted',
  'discarded',
  'superseded',
])
const LIST_REFUSED = () => '日程列表现在读不出。'

export type SchedulePageProps = Readonly<{
  client: Client
  tenant: string
  /** The Job a jump to this page names: the page opens on it. */
  job?: string
  onOpenSession?: JobDetailProps['onOpenSession']
  titles?: SessionTitlesReader
}>

export function SchedulePage(props: SchedulePageProps): JSX.Element {
  const { client, tenant, job, onOpenSession, titles } = props
  const id = readTenantText(tenant)
  if (id === undefined)
    return (
      <ListReadingPage
        title={TITLE}
        description={DESCRIPTION}
        detail={false}
        {...schedulePage.props}
      >
        <ReadingState>
          <InlineNotice tone="danger">读不出当前账户，这一页打不开。重新登录再试。</InlineNotice>
        </ReadingState>
      </ListReadingPage>
    )
  const more = {
    ...(job === undefined ? {} : { job }),
    ...(onOpenSession === undefined ? {} : { onOpenSession }),
    ...(titles === undefined ? {} : { titles }),
  }
  return <Schedules client={client} tenant={id} key={`${tenant} ${job ?? ''}`} {...more} />
}

/** The list and the reading pane, read again behind what is shown each time the page is shown again or the server tells
 * of a change to the tenant's Jobs, and on 刷新: a row's next time and the runs of the open one move together. */
function Schedules({
  client,
  tenant,
  job,
  onOpenSession,
  titles,
}: Readonly<{ client: Client; tenant: TenantId }> &
  Pick<SchedulePageProps, 'job' | 'onOpenSession' | 'titles'>): JSX.Element {
  const [span, setSpan] = useState<Span>('current')
  const [round, setRound] = useState(0)
  const [quiet, setQuiet] = useState(0)
  const [picked, setPicked] = useState<Picked | undefined>(undefined)
  const [jumped, setJumped] = useState(job)
  const page = useRef<HTMLDivElement>(null)
  const opener = onOpenSession === undefined ? {} : { onOpenSession }
  const readPage: ReadPage = (cursor, signal) =>
    client['list-schedules'](
      { tenant, control: null, terminal: span === 'all', cursor, limit: PAGE_LIMIT },
      { signal },
    )
  const again = useCallback(() => setQuiet(value => value + 1), [])
  const [first, reread] = useReading<Page>(
    `${span} ${round}`,
    signal => readPage(null, signal),
    quiet,
  )
  useShownAgain(page, again)
  useJobChanges(client, tenant, again)
  useEndedSpan(client, tenant, job, setSpan)
  const empty = first.kind === 'read' && first.value.items.length === 0
  const open = picked !== undefined || jumped !== undefined
  const [returning, setReturning] = useState<string | undefined>(undefined)
  useEffect(() => {
    if (returning === undefined || open) return
    focusRow(page.current, returning)
    setReturning(undefined)
  }, [returning, open])
  const back = (schedule: string | undefined) => {
    setPicked(undefined)
    setJumped(undefined)
    setReturning(schedule)
  }
  return (
    <ListReadingPage
      title={TITLE}
      description={DESCRIPTION}
      detail={open}
      {...schedulePage.props}
      actions={
        <IconButton
          label="刷新"
          {...scheduleRefresh.props}
          onClick={() => setRound(value => value + 1)}
        >
          <RetryIcon aria-hidden="true" />
        </IconButton>
      }
    >
      <ListReadingWorkspace detail={open} empty={empty}>
        <ListReadingDirectory
          {...scheduleList.props}
          search={
            <div ref={page} className="schedule-span" {...scheduleFilter.props}>
              <Segmented
                label="范围"
                value={span}
                onValueChange={setSpan}
                options={[
                  { value: 'current', label: '当前的' },
                  { value: 'all', label: '全部，含已结束的' },
                ]}
              />
            </div>
          }
        >
          <ReadBlock read={shown(first, LIST_REFUSED)} onRetry={reread}>
            {value => (
              <Pages first={value} readPage={readPage} picked={picked} onPick={setPicked} />
            )}
          </ReadBlock>
        </ListReadingDirectory>
        <ListReadingMain
          {...scheduleReading.props}
          reading={jumped !== undefined ? `job ${jumped}` : (picked?.schedule ?? null)}
        >
          {jumped !== undefined ? (
            <JobDetailView
              key={`${jumped} ${round}`}
              client={client}
              tenant={tenant}
              opened={{ job: jumped, local: undefined }}
              backLabel="回到日程"
              onBack={() => back(undefined)}
              round={round + quiet}
              {...opener}
              {...(titles === undefined ? {} : { titles })}
            />
          ) : picked === undefined ? (
            <ReadingState>
              {empty ? (
                <NoneHere client={client} tenant={tenant} span={span} again={round + quiet} />
              ) : (
                <EmptyState icon={TimeIcon} title="选一个日程看它的安排。" />
              )}
            </ReadingState>
          ) : (
            <ScheduleDetailView
              key={`${picked.schedule} ${round}`}
              client={client}
              tenant={tenant}
              picked={picked}
              shown={quiet}
              onBack={() => back(picked.schedule)}
              {...opener}
              {...(titles === undefined ? {} : { titles })}
            />
          )}
        </ListReadingMain>
      </ListReadingWorkspace>
    </ListReadingPage>
  )
}

function focusRow(page: HTMLElement | null, schedule: string): void {
  const list = page?.closest('.list-reading-directory')
  const rows = list?.querySelectorAll<HTMLElement>('[data-schedule-row]') ?? []
  for (const row of rows) if (row.dataset['scheduleRow'] === schedule) row.focus()
}

function useEndedSpan(
  client: Client,
  tenant: TenantId,
  job: string | undefined,
  setSpan: (span: Span) => void,
): void {
  useEffect(() => {
    if (job === undefined) return undefined
    const abort = new AbortController()
    const { signal } = abort
    void (async () => {
      const read = await readOnce<JobDetail>(() => client['read-job']({ tenant, job }, { signal }))
      const schedule = read.kind === 'read' ? read.value.schedule : null
      if (schedule === null || signal.aborted) return
      const found = await readOnce<ScheduleCard>(() =>
        client['read-schedule']({ tenant, schedule }, { signal }),
      )
      if (!signal.aborted && found.kind === 'read' && ENDED.has(found.value.control)) setSpan('all')
    })()
    return () => abort.abort()
  }, [client, tenant, job, setSpan])
}

function NoneHere({
  client,
  tenant,
  span,
  again,
}: Readonly<{ client: Client; tenant: TenantId; span: Span; again: number }>): JSX.Element | null {
  const [ended] = useReading<Page>(
    span,
    signal =>
      span === 'all'
        ? Promise.resolve({ outcome: 'succeeded', body: { items: [], next: null } })
        : client['list-schedules'](
            { tenant, control: null, terminal: true, cursor: null, limit: 1 },
            { signal },
          ),
    again,
  )
  if (ended.kind === 'reading') return null
  const some = ended.kind === 'read' && ended.value.items.length > 0
  return <EmptyState icon={TimeIcon} title={some ? NONE_CURRENT : NONE_YET} />
}

type Choice = Readonly<{ picked: Picked | undefined; onPick: (picked: Picked) => void }>

/** The rows of the first page, then each page after it, asked for once the end of the one before comes into view. */
function Pages({
  first,
  readPage,
  ...choice
}: Readonly<{ first: Page; readPage: ReadPage }> & Choice): JSX.Element {
  const [cursors, setCursors] = useState<readonly string[]>([])
  const more = (next: string) => setCursors(list => [...list, next])
  return (
    <>
      <Rows items={first.items} {...choice} />
      {cursors.length === 0 && <ReadOnEnd next={first.next} onEnd={more} />}
      {cursors.map((cursor, at) => (
        <LaterPage
          key={cursor}
          cursor={cursor}
          readPage={readPage}
          last={at === cursors.length - 1}
          onMore={more}
          {...choice}
        />
      ))}
    </>
  )
}

function LaterPage({
  cursor,
  readPage,
  last,
  onMore,
  ...choice
}: Readonly<{
  cursor: string
  readPage: ReadPage
  last: boolean
  onMore: (next: string) => void
}> &
  Choice): JSX.Element {
  const [page, reread] = useReading<Page>(cursor, signal => readPage(cursor, signal))
  return (
    <ReadBlock read={shown(page, LIST_REFUSED)} onRetry={reread}>
      {value => (
        <>
          <Rows items={value.items} {...choice} />
          {last && <ReadOnEnd next={value.next} onEnd={onMore} />}
        </>
      )}
    </ReadBlock>
  )
}

/** One row per schedule: its mark, its name, a word only when it is not the normal one, and its next time. */
function Rows({
  items,
  picked,
  onPick,
}: Readonly<{ items: readonly ScheduleCard[] }> & Choice): JSX.Element {
  return (
    <>
      {items.map(item => (
        <ListReadingRow
          key={item.schedule}
          {...scheduleListRow.props}
          data-schedule-row={item.schedule}
          mark={<TimeIcon />}
          title={scheduleName(item)}
          facts={stateNote(item)?.word}
          time={nextText(item)}
          selected={item.schedule === picked?.schedule}
          onSelect={() => onPick({ schedule: item.schedule, name: scheduleName(item) })}
        />
      ))}
    </>
  )
}
