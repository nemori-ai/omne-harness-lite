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
import type { ConversationOf } from '../notification/conversation.ts'
import { sendAsSource, sourceRequest, type SourceEvent } from '../notification/source-send.ts'
import { SCHEDULE_JOBS, SCHEDULE_REMINDERS } from './sources.ts'

const HAPPENED: Readonly<Record<Exclude<ScheduleNoticeEvent, 'due'>, string>> = {
  started: '开始了',
  succeeded: '成功了',
  failed: '失败了',
  cancelled: '取消了',
  blocked: '受阻了',
  'result.notify': '成果到了',
  'result.inbox': '成果到了',
}

/** The events named to a person: a reminder to its owner, a published result to its audience (Notification's person of the tenant). */
const NAMED: ReadonlySet<ScheduleNoticeEvent> = new Set(['due', 'result.notify', 'result.inbox'])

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
      title: `${notice.label ?? '一份作业'} ${HAPPENED[notice.event]}`,
      body: notice.reason ?? '',
    }
  const body = notice.content?.body ?? ''
  const given = notice.content?.title ?? ''
  return { title: given === '' ? (body.split('\n')[0] ?? '') : given, body }
}

/** One event of a Job as an event of the schedule's sources. Its identity is the Job and the event: handed again, it is recalled, not sent twice. Null when the owner is no tenant. */
function noticeEvent(notice: ScheduleNotice, place: string | null): SourceEvent | null {
  if (notice.owner.kind !== 'tenant') return null
  const { tenant, source, eventId } = identityOf(notice.owner.tenantId, notice)
  return {
    tenant,
    source: source as SourceEvent['source'],
    eventId,
    type: notice.event,
    subject: notice.scheduleId ?? notice.jobId,
    place,
    at: notice.at,
    ...contentOf(notice),
    locator: { kind: 'job', ref: notice.jobId },
    named: NAMED.has(notice.event) ? [{ kind: 'person' }] : [],
  }
}

export function noticeRequest(
  notice: ScheduleNotice,
  place: string | null = null,
): SendRequestInput | null {
  const event = noticeEvent(notice, place)
  return event === null ? null : sourceRequest(event)
}

async function placeOf(
  { owner, session }: ScheduleNotice,
  conversation: ConversationOf,
): Promise<string | null> {
  return owner.kind !== 'tenant' || session === null ? null : conversation(owner.tenantId, session)
}

const contextOf = (tenant: string, notice: ScheduleNotice): CallContext => ({
  tenant: tenantIdSchema.parse(tenant),
  subject: null,
  actor: { kind: 'system', source: sourceOf(notice) },
})

/** The schedule's events told through Notification, as the system under the schedule's own sources, to the tenant that owns the Job. */
export function createScheduleNoticeSink(
  sending: () => NotificationSending | undefined,
  conversation: ConversationOf,
): ScheduleNoticeSink {
  return {
    async hand(notice): Promise<ScheduleNoticeAnswer> {
      const event = noticeEvent(notice, await placeOf(notice, conversation))
      if (event === null) return { kind: 'refused', reason: 'owner-is-not-a-tenant' }
      return sendAsSource(sending(), event)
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
