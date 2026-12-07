import { scheduleProtocol, type ScheduleProtocol } from '@omne-harness/schedule-protocol'
import {
  needPoint,
  needProtocol,
  type PointSink,
  type RenderPointSink,
  type ServiceKey,
} from '@omne-harness/shell-contract'
import { defineUiModule } from '@omne-harness/shell-contract/cordis'
import type { ClientOf } from '@omne-harness/sdk/core'
import { ACTIVATION_KIND } from './model/activation.ts'
import type { SessionTitles } from './model/session-titles.ts'
import { ActivationDetail } from './view/activation.tsx'
import { JobProvenance } from './view/job-provenance.tsx'
import { ScheduleObjectPicker, type ObjectPickerSubject } from './view/object-picker.tsx'
import { SchedulePage } from './view/schedule-page.tsx'
import { scheduleParts } from './parts.ts'

export const SCHEDULE_PAGE_ID = 'schedules'
export const SCHEDULE_PAGE_ORDER = 12
export const SCHEDULE_JOB_PROVENANCE = 'schedule.job-provenance'
export const SCHEDULE_SOURCES = ['schedule.jobs', 'schedule.reminders'] as const

type Target = Readonly<{ page: string; subject: string }>

/** Where a jump to a Job goes: the shell's navigate takes these two, and the schedule page opens on that Job. */
export const scheduleJobTarget = (job: string): Target => ({ page: SCHEDULE_PAGE_ID, subject: job })

const OF_SCHEDULE = 'schedule:'
export const scheduleTarget = (schedule: string): Target => ({
  page: SCHEDULE_PAGE_ID,
  subject: `${OF_SCHEDULE}${schedule}`,
})
const namedBy = (subject: string | undefined) => {
  if (subject === undefined) return {}
  return subject.startsWith(OF_SCHEDULE)
    ? { schedule: subject.slice(OF_SCHEDULE.length) }
    : { job: subject }
}

/** What the assembly hands in: a release card's typed detail by kind; where a jump to a session goes; the open session's
 * status line; where sessions' titles are read; and how a source's object is picked for a subscription. */
export type ScheduleUiOptions = Readonly<{
  releaseDetail?: RenderPointSink<string>
  conversation?: (session: string, run?: string) => Target
  sessionStatus?: PointSink<{ readonly session: string }>
  sessionTitles?: ServiceKey<SessionTitles>
  objectPickers?: RenderPointSink<ObjectPickerSubject>
  drbPlace?: (drb: string) => Readonly<{ page: string; subject?: string }>
}>

/** The schedule page, placed whether or not `schedule/v3` is served; and, when the assembly
 * hands in the point, how a release card draws a call that would bring a schedule into effect. */
export function createScheduleUiModule(options: ScheduleUiOptions = {}) {
  return defineUiModule({
    name: 'schedule-ui',
    needs: {
      schedule: needProtocol<ClientOf<ScheduleProtocol>>(scheduleProtocol),
      sessionTitles: needPoint(options.sessionTitles, { optional: true }),
    },
    apply(shell, { schedule: client, sessionTitles }) {
      for (const part of scheduleParts) part.declare(shell)
      const go = (target: Target): void => shell.navigate(target.page, target.subject)
      const { conversation } = options
      const opener =
        conversation === undefined
          ? {}
          : { onOpenSession: (session: string, run?: string) => go(conversation(session, run)) }
      const { drbPlace } = options
      const drbOpener =
        drbPlace === undefined
          ? {}
          : {
              onOpenDrb: (drb: string): void => {
                const { page, subject } = drbPlace(drb)
                shell.navigate(page, subject)
              },
            }
      shell.contribute('pages', {
        id: SCHEDULE_PAGE_ID,
        title: '日程',
        order: SCHEDULE_PAGE_ORDER,
        icon: 'time',
        render: ({ scope, subject }) =>
          scope === undefined ? null : (
            <SchedulePage
              client={client}
              tenant={scope}
              {...namedBy(subject)}
              {...opener}
              {...drbOpener}
              titles={sessionTitles}
            />
          ),
      })
      options.sessionStatus?.contribute(shell, {
        id: SCHEDULE_JOB_PROVENANCE,
        order: 10,
        render: ({ scope, subject }) => (
          <JobProvenance
            client={client}
            tenant={scope}
            session={subject.session}
            onOpenJob={job => go(scheduleJobTarget(job))}
          />
        ),
      })
      options.releaseDetail?.put(shell, ACTIVATION_KIND, ({ subject }) => (
        <ActivationDetail value={subject} />
      ))
      for (const source of SCHEDULE_SOURCES)
        options.objectPickers?.put(shell, source, ({ subject }) => (
          <ScheduleObjectPicker client={client} subject={subject} />
        ))
    },
  })
}
