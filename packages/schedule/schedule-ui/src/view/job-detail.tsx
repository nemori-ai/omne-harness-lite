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
  jobFact,
  jobWord,
  ORIGIN_WORDS,
  requirementText,
  type JobDetail,
} from '../model/jobs.ts'
import { deliveredOf, sessionOf } from '../model/job-session.ts'
import { readOnce, UNREADABLE_TEXT, useReading, type Reading } from '../model/reading.ts'
import { useSessionTitle, type SessionTitlesReader } from '../model/session-titles.ts'
import { localText, sessionText } from '../model/words.ts'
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
  local === undefined
    ? '这一次运行'
    : local === null
      ? '直接发起的运行'
      : `${localText(local)} 的运行`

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
        <ReadBlock read={shown(detail, () => '看不到这一次运行。')} onRetry={reread}>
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
      ? { kind: 'refused', text: '这一次已经结束了，不用再取消。' }
      : { kind: 'refused', text: '已经要求过它停下了。' }
  }
  if (reading.kind === 'refused') {
    if (reading.outcome === 'not-committed') return { kind: 'idle' }
    if (reading.outcome === 'not-visible') return { kind: 'refused', text: '看不到这一次运行。' }
    return { kind: 'unknown', actionId }
  }
  if (reading.kind === 'reading') return { kind: 'pending' }
  if (reading.reason === 'denied') return { kind: 'refused', text: '你没有权限取消它。' }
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
        不知道取消成没成。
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
  if (notice.state === 'pending') return '还没交给通知'
  if (notice.state === 'unknown') return '不知道通知收到没有'
  return notice.refusal === null ? '通知没有接下' : `通知没有接下：${notice.refusal}`
}

function Notices({ notices }: Readonly<{ notices: JobDetail['notices'] }>): JSX.Element | null {
  const unhanded = (notices ?? []).flatMap(notice => {
    const said = handing(notice)
    return said === null ? [] : [{ notice, said }]
  })
  if (unhanded.length === 0) return null
  return (
    <Section id="schedule-job-notices" title="交给通知的事件">
      <ul className="schedule-steps" aria-label="交给通知的每个事件">
        {unhanded.map(({ notice, said }, index) => (
          <li key={`${notice.event} ${index}`}>
            <Ago at={encodeInstant(notice.at)} /> {EVENT_WORDS[notice.event]} · {said}
          </li>
        ))}
      </ul>
    </Section>
  )
}

type Delivery = NonNullable<JobDetail['deliveries']>[number]

const DELIVERY_ORDER: readonly Delivery['item'][] = ['publication', 'return', 'archive']
const DELIVERY_WORDS: Readonly<Record<Delivery['item'], string>> = {
  publication: '发布',
  return: '回传',
  archive: '归档',
}

type DeliveryProps = Readonly<{
  delivery: Delivery
  tenant: TenantId
  titles: SessionTitlesReader | undefined
}>

function DeliveryRow({ delivery, tenant, titles }: DeliveryProps): JSX.Element {
  const { item, target, refusal } = delivery
  const verb = DELIVERY_WORDS[item]
  const master = item === 'return' && target !== null ? target : undefined
  const title = useSessionTitle(titles, tenant, master)
  const to =
    target === null ? null : master === undefined ? (
      <>
        到 <code>{target}</code>
      </>
    ) : (
      `给${sessionText(title)}`
    )
  const said: Readonly<Record<Delivery['state'], ReactNode>> = {
    handed: (
      <>
        已{verb}
        {to}
      </>
    ),
    pending: (
      <>
        还没{verb}
        {to}
      </>
    ),
    unknown: (
      <>
        {verb}
        {to}，还不知道成没成，会再查
      </>
    ),
    refused: (
      <>
        {verb}
        {to}，<StateWord state="refused" />
        {refusal === null ? null : `：${refusal}`}
      </>
    ),
  }
  return <FactRow term={verb}>{said[delivery.state]}</FactRow>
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
  const delivered = deliveredOf(detail.where)
  const asked = requirementText(detail.work)
  const carried = carriedText(detail.where, title)
  const byline = [
    detail.origin === 'due' || detail.origin === 'catchUp'
      ? undefined
      : ORIGIN_WORDS[detail.origin],
    jobFact(detail, Date.now()),
  ]
    .filter(part => part !== undefined && part !== '')
    .join(' · ')
  const open = place !== null && onOpenSession !== undefined && (
    <IconButton
      label="打开会话"
      className="schedule-open-session"
      onClick={() => onOpenSession(place.session, place.run)}
    >
      <OpenIcon aria-hidden="true" />
    </IconButton>
  )
  return (
    <>
      <h2 className="schedule-record-title" {...scheduleJob.props}>
        {titleOf(detail.local)}
      </h2>
      {byline === '' ? null : <p className="schedule-record-byline">{byline}</p>}
      <FactList className="schedule-record-facts" aria-label="运行详情">
        {word === undefined ? null : (
          <FactRow term="状态">
            <JobWord word={word} />
          </FactRow>
        )}
        {asked === '' ? null : <FactRow term="要做的事">{asked}</FactRow>}
        {carried === undefined ? null : (
          <FactRow term="在哪里跑">
            <span>{carried}</span>
            {open}
          </FactRow>
        )}
        {DELIVERY_ORDER.flatMap(item =>
          (detail.deliveries ?? [])
            .filter(delivery => delivery.item === item)
            .map(delivery => (
              <DeliveryRow
                key={delivery.operationKey}
                delivery={delivery}
                tenant={tenant}
                titles={titles}
              />
            )),
        )}
      </FactList>
      <Notices notices={detail.notices} />
      {delivered === null || delivered.length === 0 ? null : (
        <Section id="schedule-job-results" title="交付物">
          {delivered === 'unread' ? (
            <p className="schedule-note">交付物此刻读不到。</p>
          ) : (
            <ul className="schedule-steps" aria-label="交付物">
              {delivered.map(name => (
                <li key={name}>{name}</li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </>
  )
}
