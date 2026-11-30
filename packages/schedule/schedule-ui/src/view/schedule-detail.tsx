import type { TenantId } from '@omne-harness/public-contract'
import type { ScheduleProtocol } from '@omne-harness/schedule-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  Ago,
  BackIcon,
  Button,
  FactList,
  FactRow,
  IconButton,
  ReadingDocument,
  ReadingToolbar,
  StatusPill,
  ReadBlock,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useCallback, useState, type JSX } from 'react'
import { useReading } from '../model/reading.ts'
import { useSessionTitle, type SessionTitlesReader } from '../model/session-titles.ts'
import {
  authorText,
  CONTROL_WORDS,
  nextText,
  runnableText,
  sessionText,
  stateNote,
  type ScheduleDetail,
  type Succeeded,
} from '../model/words.ts'
import { shown } from './shown.ts'
import { JobDetailView, type JobDetailProps, type OpenedJob } from './job-detail.tsx'
import { ScheduleRuns, useJobChanges } from './schedule-runs.tsx'
import { scheduleTitle } from '../parts.ts'

type Client = ClientOf<ScheduleProtocol>
type Preview = Succeeded<'preview'>

const UPCOMING_COUNT = 5

/** The schedule a row opened, with the name the row showed, which the toolbar keeps while the record is read. */
export type Picked = Readonly<{ schedule: string; label: string | null }>

export type ScheduleDetailProps = Readonly<{
  client: Client
  tenant: TenantId
  picked: Picked
  onBack: () => void
  onOpenSession?: JobDetailProps['onOpenSession']
  titles?: SessionTitlesReader
  shown?: number
}>

/** The reading pane on one schedule, or on one of its Jobs; a change the server tells of reads both again. */
export function ScheduleDetailView(props: ScheduleDetailProps): JSX.Element {
  const { client, tenant, picked, shown = 0 } = props
  const [job, setJob] = useState<OpenedJob | null>(null)
  const [changes, setRound] = useState(0)
  const round = changes + shown
  useJobChanges(
    client,
    tenant,
    useCallback(() => setRound(value => value + 1), []),
  )
  if (job !== null)
    return (
      <JobDetailView
        client={client}
        tenant={tenant}
        opened={job}
        backLabel={`回到${picked.label ?? '未命名'}`}
        onBack={() => setJob(null)}
        round={round}
        {...(props.onOpenSession === undefined ? {} : { onOpenSession: props.onOpenSession })}
        {...(props.titles === undefined ? {} : { titles: props.titles })}
      />
    )
  return <ScheduleReading {...props} round={round} onOpen={setJob} />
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
  titles,
}: ScheduleDetailProps &
  Readonly<{ round: number; onOpen: (job: OpenedJob) => void }>): JSX.Element {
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
        name={picked.label ?? '未命名'}
        back={
          <IconButton label="回到列表" onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      />
      <ReadingDocument>
        <ReadBlock read={shown(detail, () => '看不到这条日程。')} onRetry={rereadDetail}>
          {value => (
            <Record detail={value} tenant={tenant} titles={titles} onOpenSession={onOpenSession} />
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
            blocked={
              detail.kind === 'read' && detail.value.standing === 'blocked'
                ? (detail.value.next ?? undefined)
                : undefined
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

/** The record: the name as its title, who made it and how long ago, then its facts. */
function Record({
  detail,
  ...author
}: Readonly<{ detail: ScheduleDetail }> & AuthorProps): JSX.Element {
  const note = stateNote(detail)
  return (
    <>
      <h2 className="schedule-record-title" {...scheduleTitle.props}>
        {detail.label ?? '未命名'}
      </h2>
      <p className="schedule-record-byline">
        <Author author={detail.author} {...author} /> · <Ago at={encodeInstant(detail.createdAt)} />
      </p>
      <FactList className="schedule-record-facts" aria-label="日程详情">
        <FactRow term="状态">
          <StatusPill tone={note?.tone ?? 'neutral'}>
            {note?.word ?? CONTROL_WORDS.active}
          </StatusPill>
        </FactRow>
        <FactRow term="能否运行">{runnableText(detail)}</FactRow>
        <FactRow term="下一次">{nextText(detail)}</FactRow>
        <FactRow term="修订">{detail.revision}</FactRow>
      </FactList>
    </>
  )
}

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
  const named = sessionText(author.session, title)
  const gap = named.startsWith('「') ? '' : ' '
  return (
    <>
      agent 在会话{gap}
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
      {gap}里建的
    </>
  )
}
