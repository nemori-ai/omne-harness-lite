import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  Ago,
  BackIcon,
  Button,
  EditIcon,
  FactList,
  FactRow,
  IconButton,
  OpenIcon,
  InlineNotice,
  PauseIcon,
  PlayIcon,
  ReadingDocument,
  ReadingToolbar,
  Section,
  StatusPill,
  ReadBlock,
  UndoIcon,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useState, type JSX } from 'react'
import { filledOf, type Filled } from '../model/form.ts'
import { readOnce, useReading, type Answer } from '../model/reading.ts'
import { useSessionTitle, type SessionTitlesReader } from '../model/session-titles.ts'
import {
  archiveDrb,
  archivePlace,
  authorText,
  ENDED,
  nextText,
  scheduleName,
  sessionText,
  stateNote,
  type ScheduleDetail,
  type Succeeded,
} from '../model/words.ts'
import { rhythmOf } from '../model/rhythm.ts'
import { shown } from './shown.ts'
import { JobDetailView, type JobDetailProps, type OpenedJob } from './job-detail.tsx'
import { ScheduleRuns } from './schedule-runs.tsx'
import { ScheduleForm } from './schedule-form.tsx'
import { CHANGED_TEXT, settledOf, UNKNOWN_TEXT } from '../model/writes.ts'
import { scheduleArchive, scheduleEdit, schedulePause, scheduleTitle } from '../parts.ts'

type Client = ClientOf<ScheduleProtocol>
type Preview = Succeeded<'preview'>

const UPCOMING_COUNT = 5

/** The schedule a row opened, with the name the row showed, which the toolbar keeps while the record is read. */
export type Picked = Readonly<{ schedule: string; name: string }>

export type ScheduleDetailProps = Readonly<{
  client: Client
  tenant: TenantId
  picked: Picked
  onBack: () => void
  onOpenSession?: JobDetailProps['onOpenSession']
  onOpenDrb?: (drb: string) => void
  titles?: SessionTitlesReader
  shown?: number
  featureTitle?: (feature: string) => string | undefined
  onSaved?: (detail: ScheduleDetail) => void
  previewDelayMs?: number
}>

type Editing = Readonly<{ detail: ScheduleDetail; filled: Filled }>

/** The reading pane on one schedule, or on one of its Jobs; each new `shown` of the page reads both again. */
export function ScheduleDetailView(props: ScheduleDetailProps): JSX.Element {
  const { client, tenant, picked, shown = 0 } = props
  const [job, setJob] = useState<OpenedJob | null>(null)
  const [editing, setEditing] = useState<Editing | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [tick, setTick] = useState(0)
  const round = shown + tick
  const saved = (detail: ScheduleDetail) => {
    setEditing(null)
    setNotice(null)
    setTick(value => value + 1)
    props.onSaved?.(detail)
  }
  const changed = () => {
    setEditing(null)
    setNotice(CHANGED_TEXT)
    setTick(value => value + 1)
  }
  if (editing !== null)
    return (
      <ScheduleForm
        client={client}
        tenant={tenant}
        mode={{ kind: 'edit', ...editing }}
        backLabel={`回到${picked.name}`}
        onBack={() => setEditing(null)}
        onDone={saved}
        onChanged={changed}
        {...(props.previewDelayMs === undefined ? {} : { previewDelayMs: props.previewDelayMs })}
      />
    )
  if (job !== null)
    return (
      <JobDetailView
        client={client}
        tenant={tenant}
        opened={job}
        backLabel={`回到${picked.name}`}
        onBack={() => setJob(null)}
        round={round}
        {...(props.onOpenSession === undefined ? {} : { onOpenSession: props.onOpenSession })}
        {...(props.titles === undefined ? {} : { titles: props.titles })}
      />
    )
  return (
    <ScheduleReading
      {...props}
      round={round}
      onOpen={setJob}
      notice={notice}
      onEdit={detail => {
        const filled = filledOf(detail.definition)
        if (filled !== undefined) setEditing({ detail, filled })
      }}
      onSaved={saved}
      onChanged={changed}
    />
  )
}

/** The record and its runs, each read on its own; the runs come once the record has its answer, so nothing moves. */
function ScheduleReading({
  client,
  tenant,
  picked,
  onBack,
  round,
  onOpen,
  onOpenSession,
  onOpenDrb,
  titles,
  featureTitle,
  notice,
  onEdit,
  onSaved,
  onChanged,
}: ScheduleDetailProps &
  Readonly<{
    round: number
    onOpen: (job: OpenedJob) => void
    notice: string | null
    onEdit: (detail: ScheduleDetail) => void
    onChanged: () => void
  }>): JSX.Element {
  const { schedule } = picked
  const [detail, rereadDetail] = useReading<ScheduleDetail>(
    schedule,
    signal => client['read-schedule']({ tenant, schedule }, { signal }),
    round,
  )
  const [preview, rereadPreview] = useReading<Preview>(
    schedule,
    signal =>
      client.preview(
        { tenant, source: { kind: 'schedule', schedule }, count: UPCOMING_COUNT },
        { signal },
      ),
    round,
  )
  const reasons =
    detail.kind === 'read' && detail.value.standing !== 'ready' ? detail.value.reasons : undefined
  return (
    <>
      <ReadingToolbar
        name={detail.kind === 'read' ? scheduleName(detail.value) : picked.name}
        back={
          <IconButton label="回到列表" onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      >
        {detail.kind === 'read' && (
          <Actions
            client={client}
            tenant={tenant}
            detail={detail.value}
            onEdit={onEdit}
            onSaved={detail => onSaved?.(detail)}
            onChanged={onChanged}
          />
        )}
      </ReadingToolbar>
      <ReadingDocument>
        {notice === null ? null : <InlineNotice tone="neutral">{notice}</InlineNotice>}
        <ReadBlock read={shown(detail, () => '看不到这条日程。')} onRetry={rereadDetail}>
          {value => (
            <Record
              detail={value}
              tenant={tenant}
              titles={titles}
              onOpenSession={onOpenSession}
              featureTitle={featureTitle}
              archive={
                <ArchiveRow
                  client={client}
                  tenant={tenant}
                  detail={value}
                  onOpenDrb={onOpenDrb}
                  onSaved={saved => onSaved?.(saved)}
                  onChanged={onChanged}
                />
              }
            />
          )}
        </ReadBlock>
        {detail.kind !== 'reading' && (
          <ScheduleRuns
            client={client}
            tenant={tenant}
            schedule={schedule}
            preview={preview}
            rereadPreview={rereadPreview}
            reasons={reasons}
            control={detail.kind === 'read' ? detail.value.control : undefined}
            staggerMs={
              detail.kind === 'read' ? (detail.value.subscription?.staggerOffsetMs ?? 0) : 0
            }
            round={round}
            count={UPCOMING_COUNT}
            onOpen={onOpen}
          />
        )}
      </ReadingDocument>
    </>
  )
}

type Hold = 'pause' | 'resume' | 'confirm' | 'withdraw'
type Holding =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'pending' }>
  | Readonly<{ kind: 'told'; text: string }>
  | Readonly<{ kind: 'unknown'; act: Hold; again: () => Promise<Answer> }>
type Written = Readonly<{
  onSaved: (detail: ScheduleDetail) => void
  onChanged: () => void
}>

function useWrite({ onSaved, onChanged }: Written) {
  const [state, setState] = useState<Holding>({ kind: 'idle' })
  const run = async (act: Hold, send: () => Promise<Answer>, recall: () => Promise<Answer>) => {
    const sent = state.kind === 'unknown' ? 'again' : 'first'
    setState({ kind: 'pending' })
    const settled = settledOf(act, await readOnce<ScheduleDetail>(send), sent)
    if (settled.kind === 'done') {
      setState({ kind: 'idle' })
      return onSaved(settled.detail)
    }
    if (settled.kind === 'changed') {
      setState({ kind: 'idle' })
      return onChanged()
    }
    if (settled.kind === 'told') return setState({ kind: 'told', text: settled.said.text })
    if (settled.kind === 'not-done') return setState({ kind: 'idle' })
    return setState({ kind: 'unknown', act, again: recall })
  }
  return [state, run] as const
}

function WriteNotice({
  state,
  run,
}: Readonly<{ state: Holding; run: ReturnType<typeof useWrite>[1] }>): JSX.Element | null {
  if (state.kind === 'told') return <InlineNotice tone="neutral">{state.text}</InlineNotice>
  if (state.kind !== 'unknown') return null
  const again = {
    label: '再确认一次',
    onClick: () => void run(state.act, state.again, state.again),
  }
  return (
    <InlineNotice tone="neutral" action={again}>
      {UNKNOWN_TEXT[state.act]}
    </InlineNotice>
  )
}

function ArchiveRow({
  client,
  tenant,
  detail,
  ...written
}: Readonly<{
  client: Client
  tenant: TenantId
  detail: ScheduleDetail
  onOpenDrb: ((drb: string) => void) | undefined
}> &
  Written): JSX.Element | null {
  const { onOpenDrb } = written
  const [state, run] = useWrite(written)
  const { archive } = detail
  if (archive === undefined) return null
  const drb = archiveDrb(archive.target)
  const send = (confirm: boolean) => {
    const act = confirm ? 'confirm' : 'withdraw'
    const body = {
      tenant,
      actionId: `${act}:${detail.schedule}:${stamp()}`,
      schedule: detail.schedule,
      revision: detail.revision,
      confirm,
    }
    void run(
      act,
      () => client['confirm-archive'](body),
      () => client['query-confirm-archive'](body),
    )
  }
  const pending = state.kind === 'pending'
  return (
    <FactRow term="归档">
      <span {...scheduleArchive.props}>
        每期的成果存进{archivePlace(archive.target)}
        {drb === undefined || onOpenDrb === undefined ? null : (
          <IconButton label="打开这份 DRB" size="icon-compact" onClick={() => onOpenDrb(drb)}>
            <OpenIcon aria-hidden="true" />
          </IconButton>
        )}
        {archive.state === 'awaiting' ? (
          <>
            {' '}
            <StatusPill tone="caution">等你确认</StatusPill>{' '}
            <Button size="compact" disabled={pending} onClick={() => send(true)}>
              确认归档
            </Button>
          </>
        ) : (
          <>
            ，<Ago at={encodeInstant(archive.at)} />
            确认的{' '}
            <IconButton label="撤销确认" disabled={pending} onClick={() => send(false)}>
              <UndoIcon aria-hidden="true" />
            </IconButton>
          </>
        )}
      </span>
      <WriteNotice state={state} run={run} />
    </FactRow>
  )
}

const stamp = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`

function Actions({
  client,
  tenant,
  detail,
  onEdit,
  onSaved,
  onChanged,
}: Readonly<{
  client: Client
  tenant: TenantId
  detail: ScheduleDetail
  onEdit: (detail: ScheduleDetail) => void
  onSaved: (detail: ScheduleDetail) => void
  onChanged: () => void
}>): JSX.Element | null {
  const [state, run] = useWrite({ onSaved, onChanged })
  if (detail.subscription !== undefined || ENDED.has(detail.control)) return null
  const editable = filledOf(detail.definition) !== undefined
  const hold: 'pause' | 'resume' | undefined =
    detail.control === 'active' ? 'pause' : detail.control === 'paused' ? 'resume' : undefined
  const toggle = (act: 'pause' | 'resume') => {
    const body = {
      tenant,
      actionId: `${act}:${detail.schedule}:${stamp()}`,
      schedule: detail.schedule,
      revision: detail.revision,
      action: { kind: act, reason: null },
    }
    void run(
      act,
      () => client['manage-schedule'](body),
      () => client['query-manage-schedule'](body),
    )
  }
  const pending = state.kind === 'pending'
  return (
    <>
      <WriteNotice state={state} run={run} />
      {editable && (
        <IconButton label="修改" {...scheduleEdit.props} onClick={() => onEdit(detail)}>
          <EditIcon aria-hidden="true" />
        </IconButton>
      )}
      {hold !== undefined && (
        <IconButton
          label={hold === 'pause' ? '暂停' : '恢复'}
          {...schedulePause.props}
          disabled={pending}
          onClick={() => toggle(hold)}
        >
          {hold === 'pause' ? <PauseIcon aria-hidden="true" /> : <PlayIcon aria-hidden="true" />}
        </IconButton>
      )}
    </>
  )
}

/** The record: the name as its title, who made it and how long ago, what it does and when, the system feature a
 * subscription made it from, its state when it is not in effect and able to run, its next time when it is, its words. */
function Record({
  detail,
  featureTitle,
  archive,
  ...author
}: Readonly<{
  detail: ScheduleDetail
  featureTitle: ScheduleDetailProps['featureTitle']
  archive: JSX.Element
}> &
  AuthorProps): JSX.Element {
  const note = stateNote(detail)
  const next = nextText(detail)
  const feature = detail.subscription?.feature
  const plan = filledOf(detail.definition)
  return (
    <>
      <h2 className="schedule-record-title" {...scheduleTitle.props}>
        {scheduleName(detail)}
      </h2>
      <p className="schedule-record-byline">
        <Author author={detail.author} {...author} /> · <Ago at={encodeInstant(detail.createdAt)} />
      </p>
      <FactList className="schedule-record-facts" aria-label="日程详情">
        {plan === undefined ? null : (
          <>
            <FactRow term="做什么">{plan.work === 'agent' ? '让 agent 干活' : '提醒'}</FactRow>
            <FactRow term="时间">{timeText(plan)}</FactRow>
          </>
        )}
        {feature === undefined ? null : (
          <FactRow term="来自">{featureText(featureTitle?.(feature))}</FactRow>
        )}
        {note === undefined ? null : (
          <FactRow term="状态">
            <StatusPill tone={note.tone}>{note.word}</StatusPill>
          </FactRow>
        )}
        {next === undefined ? null : <FactRow term="下一次">{next}</FactRow>}
        {archive}
      </FactList>
      {plan === undefined ? null : (
        <Section id="schedule-words" title={plan.work === 'agent' ? '交给 agent 的话' : '提醒的话'}>
          <p className="schedule-words">{plan.work === 'agent' ? plan.task : plan.body}</p>
        </Section>
      )}
    </>
  )
}

const timeText = (plan: Filled): string =>
  plan.when === 'once' ? `${plan.date} ${plan.time}，一次` : (rhythmOf(plan) ?? `cron ${plan.cron}`)

/** A system feature as a person knows it: 系统功能「its title」, or 一项系统功能 while the catalog does not say it. */
const featureText = (title: string | undefined): string =>
  title === undefined ? '一项系统功能' : `系统功能「${title}」`

type AuthorProps = Readonly<{
  tenant: TenantId
  titles: SessionTitlesReader | undefined
  onOpenSession: JobDetailProps['onOpenSession'] | undefined
}>

function Author({
  author,
  tenant,
  titles,
  onOpenSession,
}: Readonly<{ author: ScheduleDetail['author'] }> & AuthorProps): JSX.Element {
  const session = author.kind === 'agent' ? author.session : undefined
  const title = useSessionTitle(titles, tenant, session)
  if (author.kind !== 'agent') return <>{authorText(author)}建的</>
  const named = sessionText(title)
  return (
    <>
      agent 在
      {onOpenSession === undefined ? (
        <span title={author.session}>{named}</span>
      ) : (
        <Button
          variant="link"
          size="compact"
          className="schedule-record-session"
          title={author.session}
          onClick={() => onOpenSession(author.session)}
        >
          {named}
        </Button>
      )}
      里建的
    </>
  )
}
