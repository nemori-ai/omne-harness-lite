import type { NotificationSending, SendRequestInput } from '@omne-harness/notification-contract'
import {
  ScheduleIdSchema,
  ScheduleInstantSchema,
  ScheduleJobIdSchema,
  ScheduleOwnerSchema,
  type ScheduleNotice,
  type ScheduleNoticeEvent,
} from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import {
  createScheduleNoticeSink as sinkOf,
  noticeRequest,
} from '../../../src/rows/schedule-notification/sink.ts'

const JOB = ScheduleJobIdSchema.parse('6f1c2a4e-1b2c-4d3e-8f90-0a1b2c3d4e5f')
const SCHEDULE = ScheduleIdSchema.parse('7a1c2a4e-1b2c-4d3e-8f90-0a1b2c3d4e5f')
const own = async (_tenant: string, session: string) => session
const createScheduleNoticeSink = (sending: () => NotificationSending | undefined) =>
  sinkOf(sending, own)

const AT = ScheduleInstantSchema.parse('2026-12-01T08:00:00.000Z')
const OWNER = ScheduleOwnerSchema.parse({ kind: 'tenant', tenantId: 't-1', ownerId: 'a-1' })

const notice = (
  event: ScheduleNoticeEvent,
  over: Partial<ScheduleNotice> = {},
): ScheduleNotice => ({
  owner: OWNER,
  jobId: JOB,
  scheduleId: SCHEDULE,
  label: '晨报',
  event,
  at: AT,
  reason: null,
  content: null,
  session: null,
  ...over,
})

const request = (
  source: string,
  event: ScheduleNoticeEvent,
  title: string,
  body: string,
  named: SendRequestInput['event']['named'] = [],
): SendRequestInput => ({
  identity: { tenant: 't-1', source, eventId: `${JOB}:${event}` },
  event: {
    type: event,
    subject: SCHEDULE,
    place: null,
    at: AT,
    content: { title, body, locator: { kind: 'job', ref: JOB } },
    replaceKey: null,
    renotify: false,
    named,
    origin: null,
  },
})

describe('noticeRequest', () => {
  it('gives each of the eight events its whole send', () => {
    const reason = { reason: '缺模型' }
    expect([
      noticeRequest(notice('started')),
      noticeRequest(notice('succeeded')),
      noticeRequest(notice('failed', reason)),
      noticeRequest(notice('cancelled')),
      noticeRequest(notice('blocked', reason)),
      noticeRequest(notice('due', { content: { title: '喝水', body: ' 起来走走 ' } })),
      noticeRequest(notice('result.notify')),
      noticeRequest(notice('result.inbox')),
    ]).toEqual([
      request('schedule.jobs', 'started', '晨报 开始了', ''),
      request('schedule.jobs', 'succeeded', '晨报 成功了', ''),
      request('schedule.jobs', 'failed', '晨报 失败了', '缺模型'),
      request('schedule.jobs', 'cancelled', '晨报 取消了', ''),
      request('schedule.jobs', 'blocked', '晨报 受阻了', '缺模型'),
      request('schedule.reminders', 'due', '喝水', ' 起来走走 ', [{ kind: 'person' }]),
      request('schedule.jobs', 'result.notify', '晨报 成果到了', '', [{ kind: 'person' }]),
      request('schedule.jobs', 'result.inbox', '晨报 成果到了', '', [{ kind: 'person' }]),
    ])
  })

  it('titles: no label, a Job of no schedule, a reminder without title, and the length', () => {
    const titleOf = (given: ScheduleNotice) => noticeRequest(given)?.event.content.title
    const long = '长'.repeat(250)
    expect([
      titleOf(notice('failed', { label: null })),
      noticeRequest(notice('failed', { scheduleId: null }))?.event.subject,
      titleOf(notice('due', { content: { title: null, body: '第一行\n第二行' } })),
      titleOf(notice('due', { content: { title: '', body: long } })),
      titleOf(notice('succeeded', { label: long })),
    ]).toEqual(['一份作业 失败了', JOB, '第一行', '长'.repeat(200), '长'.repeat(200)])
  })

  it('an owner that is no tenant has no send', () => {
    const fleet = ScheduleOwnerSchema.safeParse({ kind: 'fleet' })
    const owner = fleet.success ? fleet.data : ({ kind: 'fleet' } as unknown as typeof OWNER)
    expect(noticeRequest(notice('failed', { owner }))).toBeNull()
  })
})

type Sent = Awaited<ReturnType<NotificationSending['send']>>
type Queried = Awaited<ReturnType<NotificationSending['querySend']>>

function sending(send: () => Promise<Sent>, query: () => Promise<Queried>): NotificationSending {
  return { send, querySend: query, closeScope: never, prune: never }
}
const never = async (): Promise<never> => {
  throw new Error('not asked')
}

describe('the schedule notice sink', () => {
  it('maps every answer of a send', async () => {
    const hand = (answer: () => Promise<Sent>) =>
      createScheduleNoticeSink(() => sending(answer, never)).hand(notice('failed'))
    expect(
      await Promise.all([
        hand(async () => ({
          kind: 'done',
          value: { identity: {} as never, recipients: [] },
          recalled: false,
        })),
        hand(async () => ({ kind: 'refused', reason: 'not-permitted' })),
        hand(async () => ({ kind: 'basis-unavailable' })),
        hand(async () => ({ kind: 'unknown' })),
        hand(async () => {
          throw new Error('lost')
        }),
        createScheduleNoticeSink(() => undefined).hand(notice('failed')),
      ]),
    ).toEqual([
      { kind: 'taken', ref: `${JOB}:failed` },
      { kind: 'refused', reason: 'not-permitted' },
      { kind: 'unavailable' },
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'unavailable' },
    ])
  })

  it('sends as the system under the source of the event, for the tenant that owns it', async () => {
    const seen: unknown[] = []
    const sink = createScheduleNoticeSink(() =>
      sending(async (...args: unknown[]) => {
        seen.push(args[0])
        return { kind: 'unknown' }
      }, never),
    )
    await sink.hand(notice('failed'))
    await sink.hand(notice('due', { content: { title: 'x', body: '' } }))
    expect(seen).toEqual([
      { tenant: 't-1', subject: null, actor: { kind: 'system', source: 'schedule.jobs' } },
      { tenant: 't-1', subject: null, actor: { kind: 'system', source: 'schedule.reminders' } },
    ])
  })

  it('goes with the conversation of the session behind the work, and with none where there is none', async () => {
    const places: unknown[] = []
    const send = async (_ctx: unknown, request: SendRequestInput) => {
      places.push(request.event.place)
      return { kind: 'unknown' } as const
    }
    const top = async (tenant: string, session: string) => `${tenant}/${session}/top`
    const sink = sinkOf(() => ({ ...sending(never, never), send }), top)
    await sink.hand(notice('failed', { session: 'ses-1' }))
    await sink.hand(notice('failed'))
    expect(places).toEqual(['t-1/ses-1/top', null])
  })

  it('refuses an owner that is no tenant without sending', async () => {
    const owner = { kind: 'fleet' } as unknown as typeof OWNER
    const sink = createScheduleNoticeSink(() => sending(never, never))
    expect(await sink.hand(notice('failed', { owner }))).toEqual({
      kind: 'refused',
      reason: 'owner-is-not-a-tenant',
    })
  })

  it('maps every answer of a query', async () => {
    const asked: unknown[] = []
    const query = (answer: () => Promise<Queried>) =>
      createScheduleNoticeSink(() =>
        sending(never, async (...args: unknown[]) => {
          asked.push(args[1])
          return answer()
        }),
      ).query(notice('failed'))
    expect(
      await Promise.all([
        query(async () => ({
          kind: 'done',
          value: { kind: 'accepted', notifications: [] },
          recalled: false,
        })),
        query(async () => ({ kind: 'done', value: { kind: 'not-submitted' }, recalled: false })),
        query(async () => ({ kind: 'refused', reason: 'not-permitted' })),
        query(async () => ({ kind: 'basis-unavailable' })),
        query(async () => ({ kind: 'unknown' })),
        query(async () => {
          throw new Error('lost')
        }),
        createScheduleNoticeSink(() => undefined).query(notice('failed')),
      ]),
    ).toEqual([
      { kind: 'taken', ref: `${JOB}:failed` },
      { kind: 'absent' },
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'unknown' },
    ])
    expect(asked[0]).toEqual({ tenant: 't-1', source: 'schedule.jobs', eventId: `${JOB}:failed` })
  })
})
