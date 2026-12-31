import type { NotificationSending, SendRequestInput } from '@omne-harness/notification-contract'
import {
  ScheduleIdSchema,
  ScheduleInstantSchema,
  ScheduleJobIdSchema,
  ScheduleOwnerSchema,
  type ScheduleDelivery,
} from '@omne-harness/schedule-contract'
import { describe, expect, it } from 'vitest'
import {
  createReturnCarrier as carrierOf,
  returnEvent as eventOf,
} from '../../../src/rows/schedule-notification/returns.ts'
import { SESSION_PUBLICATION_CARRIER } from '../../../src/rows/schedule-session/publication.ts'

const returnEvent = (told: ScheduleDelivery) => eventOf(told, 400)
const createReturnCarrier = (sending: () => NotificationSending | undefined) =>
  carrierOf(sending, 400, async (_tenant, session) => `${session}/top`)

const JOB = ScheduleJobIdSchema.parse('6f1c2a4e-1b2c-4d3e-8f90-0a1b2c3d4e5f')
const SCHEDULE = ScheduleIdSchema.parse('7a1c2a4e-1b2c-4d3e-8f90-0a1b2c3d4e5f')
const AT = ScheduleInstantSchema.parse('2026-12-02T08:00:00.000Z')
const OWNER = ScheduleOwnerSchema.parse({ kind: 'tenant', tenantId: 't-1', ownerId: 'a-1' })

const delivery = (over: Partial<ScheduleDelivery> = {}): ScheduleDelivery => ({
  owner: OWNER,
  author: {
    kind: 'agent',
    actorRef: 'agent:coding',
    originatingSessionRef: 'ses_master',
    originatingCallRef: 'call-1',
  },
  jobId: JOB,
  scheduleId: SCHEDULE,
  label: '周报交接',
  asked: '把这一周的改动写成周报',
  item: 'return',
  carrier: { kind: 'return', ref: null },
  target: 'ses_master',
  operationKey: `${JOB}:return`,
  outcome: 'succeeded',
  reason: null,
  executionRef: 'ses_child',
  result: { ref: JOB, seriesId: null, scheduledAt: AT },
  content: { kind: 'job', jobId: JOB, executionRef: 'ses_child' },
  at: AT,
  ...over,
})

type Sent = Awaited<ReturnType<NotificationSending['send']>>
type Queried = Awaited<ReturnType<NotificationSending['querySend']>>
const never = async (): Promise<never> => {
  throw new Error('not asked')
}
function sending(send: () => Promise<Sent>, query: () => Promise<Queried>): NotificationSending {
  return { send, querySend: query, closeScope: never, prune: never }
}

describe('the return of a timed handoff', () => {
  it('is one report of schedule.handoffs named to the agent of the master session, identified by the Job and the return, pointing at the original report', () => {
    expect(returnEvent(delivery())).toEqual({
      tenant: 't-1',
      source: 'schedule.handoffs',
      eventId: `${JOB}:return`,
      type: 'report',
      subject: SCHEDULE,
      place: null,
      at: AT,
      title: '周报交接 做完了',
      body: `当初交代的：把这一周的改动写成周报\n作业：${JOB}\n会话：ses_child`,
      locator: { kind: 'job', ref: JOB },
      named: [{ kind: 'agent', ref: 'ses_master' }],
    })
    const failed = delivery({
      asked: null,
      outcome: 'failed',
      reason: 'no-final-result',
      executionRef: null,
    })
    expect([returnEvent(failed)?.title, returnEvent(failed)?.body]).toEqual([
      '周报交接 失败了',
      `作业：${JOB}\n原因：no-final-result`,
    ])
    expect(
      returnEvent(delivery({ label: null, scheduleId: null, outcome: 'cancelled' })),
    ).toMatchObject({
      title: '定时交接 取消了',
      subject: JOB,
    })
  })

  it('says a long one only as far as it is needed to know which it was', () => {
    const [asked] = returnEvent(delivery({ asked: '长'.repeat(5_000) }))?.body?.split('\n') ?? []
    expect(asked).toBe(`当初交代的：${'长'.repeat(400)}…`)
  })

  it('has no event without a tenant or a master session to name', () => {
    const owner = { kind: 'fleet' } as unknown as typeof OWNER
    expect([returnEvent(delivery({ owner })), returnEvent(delivery({ target: null }))]).toEqual([
      null,
      null,
    ])
  })

  it('goes with the conversation it returns to', async () => {
    const places: unknown[] = []
    const send = async (...args: unknown[]) => {
      places.push((args[1] as SendRequestInput).event.place)
      return { kind: 'unknown' } as const
    }
    await createReturnCarrier(() => ({ ...sending(never, never), send })).hand(delivery())
    expect(places).toEqual(['ses_master/top'])
  })

  it('sends as the system under schedule.handoffs and maps the answers of a send', async () => {
    const seen: unknown[] = []
    const hand = (answer: () => Promise<Sent>) =>
      createReturnCarrier(() =>
        sending(async (...args: unknown[]) => (seen.push(args[0]), answer()), never),
      ).hand(delivery())
    expect(
      await Promise.all([
        hand(async () => ({
          kind: 'done',
          value: { identity: {} as never, recipients: [] },
          recalled: false,
        })),
        hand(async () => ({ kind: 'refused', reason: 'not-permitted' })),
        hand(async () => ({ kind: 'unknown' })),
        createReturnCarrier(() => undefined).hand(delivery()),
        createReturnCarrier(() => sending(never, never)).hand(delivery({ target: null })),
      ]),
    ).toEqual([
      { kind: 'taken', ref: `${JOB}:return` },
      { kind: 'refused', reason: 'not-permitted' },
      { kind: 'unknown' },
      { kind: 'unavailable' },
      { kind: 'refused', reason: 'no tenant or no master session' },
    ])
    expect(seen[0]).toEqual({
      tenant: 't-1',
      subject: null,
      actor: { kind: 'system', source: 'schedule.handoffs' },
    })
  })

  it('asks after an unknown send by the same identity: accepted is taken, not submitted is absent, anything else unknown', async () => {
    const asked: unknown[] = []
    const query = (answer: () => Promise<Queried>) =>
      createReturnCarrier(() =>
        sending(never, async (...args: unknown[]) => (asked.push(args[1]), answer())),
      ).query(delivery())
    expect(
      await Promise.all([
        query(async () => ({
          kind: 'done',
          value: { kind: 'accepted', notifications: [] },
          recalled: false,
        })),
        query(async () => ({ kind: 'done', value: { kind: 'not-submitted' }, recalled: false })),
        query(async () => ({ kind: 'basis-unavailable' })),
        query(async () => {
          throw new Error('lost')
        }),
        createReturnCarrier(() => undefined).query(delivery()),
      ]),
    ).toEqual([
      { kind: 'taken', ref: `${JOB}:return` },
      { kind: 'absent' },
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'unknown' },
    ])
    expect(asked[0]).toEqual({
      tenant: 't-1',
      source: 'schedule.handoffs',
      eventId: `${JOB}:return`,
    })
  })
})

describe('the publication in the Job session', () => {
  it('stands once the Job succeeded, and is refused for a Job that did not', async () => {
    const published = delivery({
      item: 'publication',
      carrier: { kind: 'publication', ref: 'session' },
    })
    const failed = { ...published, outcome: 'failed' as const }
    expect(
      await Promise.all([
        SESSION_PUBLICATION_CARRIER.hand(published),
        SESSION_PUBLICATION_CARRIER.query(published),
        SESSION_PUBLICATION_CARRIER.hand(failed),
        SESSION_PUBLICATION_CARRIER.query(failed),
      ]),
    ).toEqual([
      { kind: 'taken', ref: `${JOB}:return` },
      { kind: 'taken', ref: `${JOB}:return` },
      { kind: 'refused', reason: 'the Job failed: it has no final result to publish' },
      { kind: 'absent' },
    ])
  })
})
