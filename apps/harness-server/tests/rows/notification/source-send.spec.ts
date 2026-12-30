import {
  sourceNameSchema,
  type NotificationSending,
  type SendRequestInput,
} from '@omne-harness/notification-contract'
import { describe, expect, it } from 'vitest'
import {
  sendAsSource,
  sourceRequest,
  type SourceEvent,
} from '../../../src/rows/notification/source-send.ts'

const SOURCE = sourceNameSchema.parse('demo.things')
const TENANT = 'tenant:v1:personal:00000000-0000-4000-8000-000000000001'
const EVENT: SourceEvent = {
  tenant: TENANT,
  source: SOURCE,
  eventId: 'thing-1:done',
  type: 'done',
  subject: 'thing-1',
  at: '2027-01-01T00:00:00.000Z',
  title: '做完了',
  body: '第一件',
  locator: { kind: 'thing', ref: 'thing-1' },
  named: [{ kind: 'person' }],
}
type Sent = Awaited<ReturnType<NotificationSending['send']>>

function sending(answer: () => Promise<Sent>) {
  const seen: unknown[] = []
  const service: NotificationSending = {
    async send(ctx, request) {
      seen.push([ctx, request])
      return answer()
    },
    querySend: async () => ({ kind: 'unknown' }),
    closeScope: async () => ({ kind: 'unknown' }),
    prune: async () => ({ kind: 'unknown' }),
  }
  return { service, seen }
}

describe('one event a source hands to Notification as itself', () => {
  it('carries the attributes and the other objects of the event, and nothing for them when there are none', () => {
    const request = sourceRequest({
      ...EVENT,
      alsoAbout: ['thing-0'],
      attributes: { service: 'billing' },
    })
    expect([request.event.alsoAbout, request.event.attributes]).toEqual([
      ['thing-0'],
      { service: 'billing' },
    ])
    const bare = sourceRequest({ ...EVENT, alsoAbout: [], attributes: {} })
    expect(['alsoAbout' in bare.event, 'attributes' in bare.event]).toEqual([false, false])
  })

  it('is the whole request, clipped to the ceilings of a title and a body', () => {
    const request: SendRequestInput = {
      identity: { tenant: TENANT, source: SOURCE, eventId: 'thing-1:done' },
      event: {
        type: 'done',
        subject: 'thing-1',
        place: null,
        at: '2027-01-01T00:00:00.000Z',
        content: { title: '做完了', body: '第一件', locator: { kind: 'thing', ref: 'thing-1' } },
        replaceKey: null,
        renotify: false,
        named: [{ kind: 'person' }],
        origin: null,
      },
    }
    expect(sourceRequest(EVENT)).toEqual(request)
    const long = sourceRequest({ ...EVENT, title: '长'.repeat(250), body: '文'.repeat(70_000) })
    expect([long.event.content.title, long.event.content.body.length]).toEqual([
      '长'.repeat(200),
      65_536,
    ])
  })

  it('is sent as the system under the name of the source, for the tenant of the event', async () => {
    const { service, seen } = sending(async () => ({
      kind: 'done',
      value: { identity: {} as never, recipients: [] },
      recalled: false,
    }))
    expect(await sendAsSource(service, EVENT)).toEqual({ kind: 'taken', ref: 'thing-1:done' })
    expect(seen).toEqual([
      [
        { tenant: TENANT, subject: null, actor: { kind: 'system', source: SOURCE } },
        sourceRequest(EVENT),
      ],
    ])
  })

  it('maps every answer, and a tenant that is none, and no service', async () => {
    const answered = (answer: () => Promise<Sent>) => sendAsSource(sending(answer).service, EVENT)
    expect(
      await Promise.all([
        answered(async () => ({ kind: 'refused', reason: 'not-permitted' })),
        answered(async () => ({ kind: 'basis-unavailable' })),
        answered(async () => ({ kind: 'unknown' })),
        answered(async () => {
          throw new Error('lost')
        }),
        sendAsSource(undefined, EVENT),
        sendAsSource(sending(async () => ({ kind: 'unknown' })).service, { ...EVENT, tenant: '' }),
      ]),
    ).toEqual([
      { kind: 'refused', reason: 'not-permitted' },
      { kind: 'unavailable' },
      { kind: 'unknown' },
      { kind: 'unknown' },
      { kind: 'unavailable' },
      { kind: 'refused', reason: 'not-a-tenant' },
    ])
  })
})
