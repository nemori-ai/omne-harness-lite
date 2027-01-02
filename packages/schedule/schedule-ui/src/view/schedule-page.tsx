import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  AddIcon,
  Button,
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
  useAgeClock,
} from '@omne-harness/ui-kit'
import { useCallback, useEffect, useRef, useState, type JSX } from 'react'
import { readOnce, useReading, type Answer, type Reading } from '../model/reading.ts'
import type { SessionTitlesReader } from '../model/session-titles.ts'
import { useShownAgain } from './shown-again.ts'
import {
  ENDED,
  scheduleName,
  stateNote,
  type ScheduleCard,
  type ScheduleDetail,
  type Succeeded,
} from '../model/words.ts'
import { planText } from '../model/rhythm.ts'
import { retryOf, shown } from './shown.ts'
import { ReadOnEnd } from './read-on-end.tsx'
import { JobDetailView, type JobDetailProps } from './job-detail.tsx'
import type { JobDetail } from '../model/jobs.ts'
import { ScheduleDetailView, type Picked } from './schedule-detail.tsx'
import { ScheduleForm } from './schedule-form.tsx'
import { FeaturesEntry, FeaturesView, hasFeatures } from './features.tsx'
import type { Catalog } from '../model/features.ts'
import { useJobChanges } from './schedule-runs.tsx'
import {
  scheduleFilter,
  scheduleList,
  scheduleListRow,
  scheduleNew,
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
const DESCRIPTION = '定好什么时候提醒你、什么时候让 agent 干活；在会话里也能让 agent 建。'
const NONE_YET = '定好的日程会列在这里。'
const NONE_CURRENT = '没有当前的日程；已结束的在「全部，含已结束的」里。'
const LIST_REFUSED = () => '日程列表现在读不出。'
const JUMPED = '这份日程'

export type SchedulePageProps = Readonly<{
  client: Client
  tenant: string
  /** The Job a jump to this page names: the page opens on it. */
  job?: string
  schedule?: string
  onOpenSession?: JobDetailProps['onOpenSession']
  onOpenDrb?: (drb: string) => void
  titles?: SessionTitlesReader
  previewDelayMs?: number
}>

const openersOf = (
  onOpenSession: SchedulePageProps['onOpenSession'],
  onOpenDrb: SchedulePageProps['onOpenDrb'],
) => ({
  ...(onOpenSession === undefined ? {} : { onOpenSession }),
  ...(onOpenDrb === undefined ? {} : { onOpenDrb }),
})

export function SchedulePage(props: SchedulePageProps): JSX.Element {
  const { client, tenant, job, schedule, onOpenSession, onOpenDrb, titles } = props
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
    ...(schedule === undefined ? {} : { schedule }),
    ...(onOpenSession === undefined ? {} : { onOpenSession }),
    ...(onOpenDrb === undefined ? {} : { onOpenDrb }),
    ...(titles === undefined ? {} : { titles }),
    ...(props.previewDelayMs === undefined ? {} : { previewDelayMs: props.previewDelayMs }),
  }
  const key = `${tenant} ${job ?? ''} ${schedule ?? ''}`
  return <Schedules client={client} tenant={id} key={key} {...more} />
}

/** The list and the reading pane, read again behind what is shown each time the page is shown again or the server tells
 * of a change to the tenant's Jobs, and on 刷新: a row's next time and the runs of the open one move together. */
function Schedules({
  client,
  tenant,
  job,
  schedule,
  onOpenSession,
  onOpenDrb,
  titles,
  previewDelayMs,
}: Readonly<{ client: Client; tenant: TenantId }> &
  Pick<
    SchedulePageProps,
    'job' | 'schedule' | 'onOpenSession' | 'onOpenDrb' | 'titles' | 'previewDelayMs'
  >): JSX.Element {
  const [span, setSpan] = useState<Span>('current')
  const [round, setRound] = useState(0)
  const [quiet, setQuiet] = useState(0)
  const [chosen, setChosen] = useState<Opened | undefined>(() => {
    if (job !== undefined) return { kind: 'job', job }
    if (schedule === undefined) return undefined
    return { kind: 'schedule', picked: { schedule, name: JUMPED } }
  })
  const page = useRef<HTMLDivElement>(null)
  const opener = openersOf(onOpenSession, onOpenDrb)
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
  const [catalog, rereadCatalog] = useReading<Catalog>(
    `features ${round}`,
    signal => client['list-features']({ tenant }, { signal }),
    quiet,
  )
  useShownAgain(page, again)
  useJobChanges(client, tenant, again)
  useEndedSpan(client, tenant, job, setSpan)
  const none = first.kind === 'read' && first.value.items.length === 0
  const gone =
    chosen?.kind === 'features' && catalog.kind === 'read' && catalog.value.items.length === 0
  const opened = gone ? undefined : chosen
  const open = opened !== undefined
  const empty = none && !hasFeatures(catalog) && !open
  const saved = (detail: ScheduleDetail) => {
    setChosen({
      kind: 'schedule',
      picked: { schedule: detail.schedule, name: scheduleName(detail) },
    })
    again()
  }
  const picked = opened?.kind === 'schedule' ? opened.picked : undefined
  const [returning, setReturning] = useState<Returning | undefined>(undefined)
  useEffect(() => {
    if (returning === undefined || open) return
    focusRow(page.current, returning)
    setReturning(undefined)
  }, [returning, open])
  const back = (row: Returning | undefined) => {
    setChosen(undefined)
    setReturning(row)
  }
  return (
    <ListReadingPage
      title={TITLE}
      description={DESCRIPTION}
      detail={open}
      {...schedulePage.props}
      actions={
        <>
          <IconButton
            label="刷新"
            {...scheduleRefresh.props}
            onClick={() => setRound(value => value + 1)}
          >
            <RetryIcon aria-hidden="true" />
          </IconButton>
          <Button
            {...scheduleNew.props}
            disabled={opened?.kind === 'new'}
            onClick={() => setChosen({ kind: 'new' })}
          >
            <AddIcon aria-hidden="true" />
            新建日程
          </Button>
        </>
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
          <FeaturesEntry
            catalog={catalog}
            selected={opened?.kind === 'features'}
            onSelect={() => setChosen({ kind: 'features' })}
          />
          <ReadBlock read={shown(first, LIST_REFUSED)} onRetry={reread}>
            {value => (
              <Pages
                first={value}
                readPage={readPage}
                fromStart={reread}
                picked={picked}
                onPick={schedule => setChosen({ kind: 'schedule', picked: schedule })}
              />
            )}
          </ReadBlock>
        </ListReadingDirectory>
        <ListReadingMain {...scheduleReading.props} reading={readingOf(opened)}>
          <ReadingPane
            client={client}
            tenant={tenant}
            opened={opened}
            round={round}
            quiet={quiet}
            none={none}
            span={span}
            catalog={catalog}
            rereadCatalog={rereadCatalog}
            back={back}
            saved={saved}
            again={again}
            {...(previewDelayMs === undefined ? {} : { previewDelayMs })}
            {...opener}
            {...(titles === undefined ? {} : { titles })}
          />
        </ListReadingMain>
      </ListReadingWorkspace>
    </ListReadingPage>
  )
}

type PaneProps = Readonly<{
  client: Client
  tenant: TenantId
  opened: Opened | undefined
  round: number
  quiet: number
  none: boolean
  span: Span
  catalog: Reading<Catalog>
  rereadCatalog: () => void
  back: (row: Returning | undefined) => void
  saved: (detail: ScheduleDetail) => void
  again: () => void
}> &
  Pick<SchedulePageProps, 'onOpenSession' | 'onOpenDrb' | 'titles' | 'previewDelayMs'>

function ReadingPane({
  client,
  tenant,
  opened,
  round,
  quiet,
  none,
  span,
  catalog,
  rereadCatalog,
  back,
  saved,
  again,
  onOpenSession,
  onOpenDrb,
  titles,
  previewDelayMs,
}: PaneProps): JSX.Element {
  const later = previewDelayMs === undefined ? {} : { previewDelayMs }
  const opener = openersOf(onOpenSession, onOpenDrb)
  const named = titles === undefined ? {} : { titles }
  if (opened?.kind === 'new')
    return (
      <ScheduleForm
        client={client}
        tenant={tenant}
        mode={{ kind: 'new' }}
        backLabel="回到列表"
        onBack={() => back(undefined)}
        onDone={saved}
        onChanged={again}
        {...later}
      />
    )
  if (opened?.kind === 'job')
    return (
      <JobDetailView
        key={`${opened.job} ${round}`}
        client={client}
        tenant={tenant}
        opened={{ job: opened.job, local: undefined }}
        backLabel="回到日程"
        onBack={() => back(undefined)}
        round={round + quiet}
        {...opener}
        {...named}
      />
    )
  if (opened?.kind === 'features')
    return (
      <FeaturesView
        client={client}
        tenant={tenant}
        catalog={catalog}
        rereadCatalog={rereadCatalog}
        round={round + quiet}
        onBack={() => back(FEATURES)}
        onChanged={again}
      />
    )
  if (opened === undefined)
    return (
      <ReadingState>
        {none ? (
          <NoneHere client={client} tenant={tenant} span={span} again={round + quiet} />
        ) : (
          <EmptyState icon={TimeIcon} title="选一个日程看它的安排。" />
        )}
      </ReadingState>
    )
  const { picked } = opened
  return (
    <ScheduleDetailView
      key={`${picked.schedule} ${round}`}
      client={client}
      tenant={tenant}
      picked={picked}
      shown={quiet}
      onBack={() => back(picked.schedule)}
      featureTitle={feature => titleIn(catalog, feature)}
      onSaved={saved}
      {...later}
      {...opener}
      {...named}
    />
  )
}

/** What the reading pane is open on: a schedule a row picked, a Job a jump named, or the system features. */
type Opened =
  | Readonly<{ kind: 'schedule'; picked: Picked }>
  | Readonly<{ kind: 'job'; job: string }>
  | Readonly<{ kind: 'features' }>
  | Readonly<{ kind: 'new' }>

function readingOf(opened: Opened | undefined): string | null {
  if (opened === undefined) return null
  if (opened.kind === 'schedule') return opened.picked.schedule
  if (opened.kind === 'new') return 'new'
  return opened.kind === 'job' ? `job ${opened.job}` : 'features'
}

const titleIn = (catalog: Reading<Catalog>, feature: string): string | undefined =>
  catalog.kind === 'read'
    ? catalog.value.items.find(item => item.name === feature)?.title
    : undefined

const FEATURES = Symbol('features')
type Returning = string | typeof FEATURES

function focusRow(page: HTMLElement | null, schedule: Returning): void {
  const list = page?.closest('.list-reading-directory')
  if (schedule === FEATURES)
    return list?.querySelector<HTMLElement>('[data-features-entry]')?.focus()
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
  fromStart,
  ...choice
}: Readonly<{ first: Page; readPage: ReadPage; fromStart: () => void }> & Choice): JSX.Element {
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
          fromStart={fromStart}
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
  fromStart,
  last,
  onMore,
  ...choice
}: Readonly<{
  cursor: string
  readPage: ReadPage
  fromStart: () => void
  last: boolean
  onMore: (next: string) => void
}> &
  Choice): JSX.Element {
  const [page, reread] = useReading<Page>(cursor, signal => readPage(cursor, signal))
  return (
    <ReadBlock read={shown(page, LIST_REFUSED)} onRetry={retryOf(page, reread, fromStart)}>
      {value => (
        <>
          <Rows items={value.items} {...choice} />
          {last && <ReadOnEnd next={value.next} onEnd={onMore} />}
        </>
      )}
    </ReadBlock>
  )
}

/** One row per schedule: its mark, its name, and under it how often and when next, or the word for why it does not run. */
function Rows({
  items,
  picked,
  onPick,
}: Readonly<{ items: readonly ScheduleCard[] }> & Choice): JSX.Element {
  const now = useAgeClock(false)
  return (
    <>
      {items.map(item => (
        <ListReadingRow
          key={item.schedule}
          {...scheduleListRow.props}
          data-schedule-row={item.schedule}
          mark={<TimeIcon />}
          title={scheduleName(item)}
          facts={stateNote(item)?.word ?? planText(item, now)}
          selected={item.schedule === picked?.schedule}
          onSelect={() => onPick({ schedule: item.schedule, name: scheduleName(item) })}
        />
      ))}
    </>
  )
}
