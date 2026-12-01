import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  Ago,
  BackIcon,
  FactList,
  FactRow,
  IconButton,
  OpenIcon,
  InlineConfirm,
  InlineNotice,
  ReadingDocument,
  ReadingToolbar,
  Section,
  ReadBlock,
  StateWord,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useRef, useState, type JSX, type ReactNode } from 'react'
import {
  carriedText,
  jobWord,
  ORIGIN_WORDS,
  requirementText,
  stepText,
  type JobDetail,
} from '../model/jobs.ts'
import { beganAt, deliveredOf, sessionOf } from '../model/job-session.ts'
import { readOnce, UNREADABLE_TEXT, useReading, type Reading } from '../model/reading.ts'
import { useSessionTitle, type SessionTitlesReader } from '../model/session-titles.ts'
import { localText } from '../model/words.ts'
import { scheduleJob, scheduleJobCancel } from '../parts.ts'
import { shown } from './shown.ts'
import { JobWord } from './job-word.tsx'

type Client = ClientOf<ScheduleProtocol>

/** The Job opened, with the time its row showed (`undefined` when opened from elsewhere) until the Job is read. */
export type OpenedJob = Readonly<{ job: string; local: string | null | undefined }>

export type JobDetailProps = Readonly<{
  client: Client
  tenant: TenantId
  opened: OpenedJob
  backLabel: string
  onBack: () => void
  round: number
  /** Opens the session a Job is carried out in, at the run its work began in; absent: sessions cannot be opened from here. */
  onOpenSession?: (session: string, run?: string) => void
  titles?: SessionTitlesReader
}>

const titleOf = (local: string | null | undefined) =>
  local === undefined ? '作业' : local === null ? '直接发起的作业' : `${localText(local)}的作业`

/** The second level of the reading pane: one Job, and 取消这一次 while it has not concluded. */
export function JobDetailView(props: JobDetailProps): JSX.Element {
  const { client, tenant, opened, backLabel, onBack, round } = props
  const [detail, reread] = useReading<JobDetail>(
    opened.job,
    signal => client['read-job']({ tenant, job: opened.job }, { signal }),
    round,
  )
  const [told, setTold] = useState<string | undefined>(undefined)
  const cancellable =
    detail.kind === 'read' && detail.value.state !== 'concluded' && detail.value.stop === 'none'
  return (
    <>
      <ReadingToolbar
        name={titleOf(detail.kind === 'read' ? detail.value.local : opened.local)}
        back={
          <IconButton label={backLabel} onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      >
        {told !== undefined ? (
          <InlineNotice tone="neutral">{told}</InlineNotice>
        ) : (
          cancellable && (
            <Cancel
              {...props}
              onDone={reread}
              onTold={text => {
                setTold(text)
                reread()
              }}
            />
          )
        )}
      </ReadingToolbar>
      <ReadingDocument>
        <ReadBlock read={shown(detail, () => '看不到这份作业。')} onRetry={reread}>
          {value => (
            <Job
              detail={value}
              tenant={tenant}
              titles={props.titles}
              onOpenSession={props.onOpenSession}
            />
          )}
        </ReadBlock>
      </ReadingDocument>
    </>
  )
}

type Cancelling =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'unknown'; actionId: string }>

type Told = Readonly<{ kind: 'refused'; text: string }>
type CancelAnswer = Reading<Readonly<{ changed?: boolean; job?: JobDetail }> | JobDetail>

/** What a cancel ends in. A cancel that changed nothing found the Job concluded or already asked to stop; a refusal is
 * said by its reason; only an answer that may or may not have been carried out is unknown. */
export function cancelling(reading: CancelAnswer, actionId: string): Cancelling | Told | 'done' {
  if (reading.kind === 'read') {
    const { value } = reading
    if (!('changed' in value) || value.changed !== false) return 'done'
    return value.job?.state === 'concluded'
      ? { kind: 'refused', text: '这一次已经收场了，不用再取消。' }
      : { kind: 'refused', text: '已经要求过它停下了。' }
  }
  if (reading.kind === 'refused') {
    if (reading.outcome === 'not-committed') return { kind: 'idle' }
    if (reading.outcome === 'not-visible') return { kind: 'refused', text: '看不到这份作业。' }
    return { kind: 'unknown', actionId }
  }
  if (reading.kind === 'reading') return { kind: 'pending' }
  if (reading.reason === 'denied') return { kind: 'refused', text: '这次登录不能取消这份作业。' }
  if (reading.reason === 'not-sent' || reading.reason === 'protocol-rejected')
    return { kind: 'refused', text: `取消没有发出：${UNREADABLE_TEXT[reading.reason]}` }
  return { kind: 'unknown', actionId }
}

/** 取消这一次: asks once, then sends; an answer it cannot know is said, and 再确认一次 asks for the same cancel. */
function Cancel({
  client,
  tenant,
  opened,
  onDone,
  onTold,
}: JobDetailProps & Readonly<{ onDone: () => void; onTold: (text: string) => void }>): JSX.Element {
  const [state, setState] = useState<Cancelling>({ kind: 'idle' })
  const actionId = useRef(`cancel:${opened.job}:${Date.now().toString(36)}`)
  const send = async (operation: 'cancel-job' | 'query-cancel-job') => {
    setState({ kind: 'pending' })
    const body = { tenant, actionId: actionId.current, job: opened.job }
    const next = cancelling(await readOnce(() => client[operation](body)), actionId.current)
    if (next === 'done') return onDone()
    if (next.kind !== 'refused') return setState(next)
    setState({ kind: 'idle' })
    onTold(next.text)
  }
  if (state.kind === 'unknown')
    return (
      <InlineNotice
        tone="neutral"
        action={{ label: '再确认一次', onClick: () => void send('query-cancel-job') }}
      >
        没有收到确定的答复
      </InlineNotice>
    )
  return (
    <span {...scheduleJobCancel.props}>
      <InlineConfirm
        tone="danger"
        confirmLabel="取消这一次"
        consequence="还没开始的不会再开始；正在跑的会被要求停下。"
        pending={state.kind === 'pending'}
        onConfirm={() => void send('cancel-job')}
      >
        取消这一次
      </InlineConfirm>
    </span>
  )
}

type Notice = NonNullable<JobDetail['notices']>[number]

const EVENT_WORDS: Readonly<Record<Notice['event'], ReactNode>> = {
  started: '开始',
  succeeded: '成功',
  failed: <StateWord state="failed" />,
  cancelled: '取消',
  blocked: '受阻',
  due: '到点',
}

function handing(notice: Notice): string | null {
  if (notice.state === 'handed') return null
  if (notice.state === 'pending') return '还没交出'
  if (notice.state === 'unknown') return '回执不知道'
  return notice.refusal === null ? '通知没有接下' : `通知没有接下：${notice.refusal}`
}

function Notices({ notices }: Readonly<{ notices: JobDetail['notices'] }>): JSX.Element | null {
  if (notices === undefined || notices.length === 0) return null
  return (
    <Section id="schedule-job-notices" title="交给通知的事件">
      <ul className="schedule-steps" aria-label="交给通知的每个事件">
        {notices.map((notice, index) => {
          const said = handing(notice)
          return (
            <li key={`${notice.event} ${index}`}>
              <Ago at={encodeInstant(notice.at)} /> {EVENT_WORDS[notice.event]}
              {said === null ? null : ` · ${said}`}
            </li>
          )
        })}
      </ul>
    </Section>
  )
}

type JobProps = Readonly<{
  detail: JobDetail
  tenant: TenantId
  titles: SessionTitlesReader | undefined
  onOpenSession: JobDetailProps['onOpenSession'] | undefined
}>

function Job({ detail, tenant, titles, onOpenSession }: JobProps): JSX.Element {
  const word = jobWord(detail)
  const place = sessionOf(detail.where)
  const title = useSessionTitle(titles, tenant, place?.session)
  const began = beganAt(detail.events)
  const delivered = deliveredOf(detail.where)
  const open = place !== null && onOpenSession !== undefined && (
    <IconButton
      label="打开会话"
      className="schedule-open-session"
      onClick={() => onOpenSession(place.session, place.run)}
    >
      <OpenIcon aria-hidden="true" />
    </IconButton>
  )
  const basis =
    detail.calendar === null
      ? `安排的修订 ${detail.revision}`
      : `${detail.calendar}，版本 ${detail.version ?? '未知'} · 安排的修订 ${detail.revision}`
  return (
    <>
      <h2 className="schedule-record-title" {...scheduleJob.props}>
        {titleOf(detail.local)}
      </h2>
      <FactList className="schedule-record-facts" aria-label="作业详情">
        <FactRow term="状态">
          <JobWord word={word} />
        </FactRow>
        <FactRow term="成因">{ORIGIN_WORDS[detail.origin]}</FactRow>
        <FactRow term="依据">{basis}</FactRow>
        <FactRow term="要求">{`${requirementText(detail.work)}（受理时冻结）`}</FactRow>
        <FactRow term="承接">
          <span title={place?.session}>{carriedText(detail.where, title)}</span>
          {open}
        </FactRow>
      </FactList>
      <Notices notices={detail.notices} />
      <Section id="schedule-job-steps" title="经过">
        <ol className="schedule-steps" aria-label="经过的每一步">
          {detail.events.map(event => (
            <li key={event.seq}>
              <Ago at={encodeInstant(event.at)} /> {stepText(event.kind)}
              {event.seq === began && open}
            </li>
          ))}
        </ol>
      </Section>
      <Section id="schedule-job-results" title="成果">
        {delivered === null ? (
          <p className="schedule-note">这份作业没有要交的成果。</p>
        ) : delivered === 'unread' ? (
          <p className="schedule-note">交付物此刻读不到。</p>
        ) : delivered.length === 0 ? (
          <p className="schedule-note">还没有交付物。</p>
        ) : (
          <>
            <p className="schedule-note">交付物留在作业会话里：</p>
            <ul className="schedule-steps" aria-label="交付物">
              {delivered.map(name => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          </>
        )}
      </Section>
    </>
  )
}
