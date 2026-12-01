import {
  tenantIdSchema,
  type CallContext,
  type NotificationSending,
  type SendIdentityInput,
  type SendRequestInput,
} from '@omne-harness/notification-contract'
import type {
  ScheduleNotice,
  ScheduleNoticeAnswer,
  ScheduleNoticeEvent,
  ScheduleNoticeSink,
  ScheduleNoticeStanding,
} from '@omne-harness/schedule-contract'
import { SCHEDULE_JOBS, SCHEDULE_REMINDERS } from './sources.ts'

const TITLE_MAX = 200

const HAPPENED: Readonly<Record<Exclude<ScheduleNoticeEvent, 'due'>, string>> = {
  started: '开始了',
  succeeded: '成功了',
  failed: '失败了',
  cancelled: '取消了',
  blocked: '受阻了',
}

const clip = (text: string) => Array.from(text).slice(0, TITLE_MAX).join('')
const sourceOf = (notice: ScheduleNotice) =>
  notice.event === 'due' ? SCHEDULE_REMINDERS.name : SCHEDULE_JOBS.name
const identityOf = (tenant: string, notice: ScheduleNotice): SendIdentityInput => ({
  tenant,
  source: sourceOf(notice),
  eventId: `${notice.jobId}:${notice.event}`,
})

function contentOf(notice: ScheduleNotice): Readonly<{ title: string; body: string }> {
  if (notice.event !== 'due')
    return {
      title: clip(`${notice.label ?? '一份作业'} ${HAPPENED[notice.event]}`),
      body: notice.reason ?? '',
    }
  const body = notice.content?.body ?? ''
  const given = notice.content?.title ?? ''
  return { title: clip(given === '' ? (body.split('\n')[0] ?? '') : given), body }
}

/** One event of a Job as one send. Its identity is the Job and the event: handed again, it is recalled, not sent twice. Null when the owner is no tenant. */
export function noticeRequest(notice: ScheduleNotice): SendRequestInput | null {
  if (notice.owner.kind !== 'tenant') return null
  return {
    identity: identityOf(notice.owner.tenantId, notice),
    event: {
      type: notice.event,
      subject: notice.scheduleId ?? notice.jobId,
      at: notice.at,
      content: { ...contentOf(notice), locator: { kind: 'job', ref: notice.jobId } },
      replaceKey: null,
      renotify: false,
      named: notice.event === 'due' ? [{ kind: 'person' }] : [],
      origin: null,
    },
  }
}

const contextOf = (tenant: string, notice: ScheduleNotice): CallContext => ({
  tenant: tenantIdSchema.parse(tenant),
  subject: null,
  actor: { kind: 'system', source: sourceOf(notice) },
})

/** The schedule's events told through Notification, as the system under the schedule's own sources, to the tenant that owns the Job. */
export function createScheduleNoticeSink(
  sending: () => NotificationSending | undefined,
): ScheduleNoticeSink {
  return {
    async hand(notice): Promise<ScheduleNoticeAnswer> {
      const request = noticeRequest(notice)
      if (request === null || notice.owner.kind !== 'tenant')
        return { kind: 'refused', reason: 'owner-is-not-a-tenant' }
      const service = sending()
      if (service === undefined) return { kind: 'unavailable' }
      const answer = await service
        .send(contextOf(notice.owner.tenantId, notice), request)
        .catch(() => ({ kind: 'unknown' }) as const)
      if (answer.kind === 'done') return { kind: 'taken', ref: request.identity.eventId }
      if (answer.kind === 'refused') return { kind: 'refused', reason: String(answer.reason) }
      return { kind: answer.kind === 'basis-unavailable' ? 'unavailable' : 'unknown' }
    },
    async query(notice): Promise<ScheduleNoticeStanding> {
      const service = sending()
      if (notice.owner.kind !== 'tenant' || service === undefined) return { kind: 'unknown' }
      const identity = identityOf(notice.owner.tenantId, notice)
      const answer = await service
        .querySend(contextOf(notice.owner.tenantId, notice), identity)
        .catch(() => ({ kind: 'unknown' }) as const)
      if (answer.kind !== 'done') return { kind: 'unknown' }
      if (answer.value.kind === 'accepted') return { kind: 'taken', ref: identity.eventId }
      return { kind: 'absent' }
    },
  }
}
