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
import { useState, type JSX } from 'react'
import { useReading } from '../model/reading.ts'
import { useSessionTitle, type SessionTitlesReader } from '../model/session-titles.ts'
import {
  authorText,
  nextText,
  scheduleName,
  sessionText,
  stateNote,
  type ScheduleDetail,
  type Succeeded,
} from '../model/words.ts'
import { shown } from './shown.ts'
import { JobDetailView, type JobDetailProps, type OpenedJob } from './job-detail.tsx'
import { ScheduleRuns } from './schedule-runs.tsx'
import { scheduleTitle } from '../parts.ts'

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
  titles?: SessionTitlesReader
  shown?: number
  featureTitle?: (feature: string) => string | undefined
}>

/** The reading pane on one schedule, or on one of its Jobs; each new `shown` of the page reads both again. */
export function ScheduleDetailView(props: ScheduleDetailProps): JSX.Element {
  const { client, tenant, picked, shown = 0 } = props
  const [job, setJob] = useState<OpenedJob | null>(null)
  const round = shown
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
  featureTitle,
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
        name={picked.name}
        back={
          <IconButton label="回到列表" onClick={onBack}>
            <BackIcon aria-hidden="true" />
          </IconButton>
        }
      />
      <ReadingDocument>
        <ReadBlock read={shown(detail, () => '看不到这条日程。')} onRetry={rereadDetail}>
          {value => (
            <Record
              detail={value}
              tenant={tenant}
              titles={titles}
              onOpenSession={onOpenSession}
              featureTitle={featureTitle}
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

/** The record: the name as its title, who made it and how long ago, then only the facts that are not the normal ones:
 * the system feature a subscription made it from, its state when it is not in effect and able to run, its next time when it is. */
function Record({
  detail,
  featureTitle,
  ...author
}: Readonly<{
  detail: ScheduleDetail
  featureTitle: ScheduleDetailProps['featureTitle']
}> &
  AuthorProps): JSX.Element {
  const note = stateNote(detail)
  const next = nextText(detail)
  const feature = detail.subscription?.feature
  return (
    <>
      <h2 className="schedule-record-title" {...scheduleTitle.props}>
        {scheduleName(detail)}
      </h2>
      <p className="schedule-record-byline">
        <Author author={detail.author} {...author} /> · <Ago at={encodeInstant(detail.createdAt)} />
      </p>
      <FactList className="schedule-record-facts" aria-label="日程详情">
        {feature === undefined ? null : (
          <FactRow term="来自">{featureText(featureTitle?.(feature))}</FactRow>
        )}
        {note === undefined ? null : (
          <FactRow term="状态">
            <StatusPill tone={note.tone}>{note.word}</StatusPill>
          </FactRow>
        )}
        {next === undefined ? null : <FactRow term="下一次">{next}</FactRow>}
      </FactList>
    </>
  )
}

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
