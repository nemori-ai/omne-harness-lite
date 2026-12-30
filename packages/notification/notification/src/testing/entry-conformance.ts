import assert from 'node:assert/strict'
import {
  channelNameSchema,
  eventFactsSchema,
  instantSchema,
  sendIdentitySchema,
  tenantIdSchema,
  type RecipientRef,
} from '@omne-harness/notification-contract'
import type { StoreAnswer, StoreRead } from '../store.ts'
import type { AcceptCommand } from '../transactions/accept.ts'
import type { StoreConformanceCase } from './store-conformance.ts'

const T1 = tenantIdSchema.parse('tenant-one')
const PERSON: RecipientRef = { kind: 'person' }
const at = (minute: number) =>
  instantSchema.parse(new Date(Date.UTC(2026, 10, 18, 6, minute)).toISOString())

const command = (eventId: string, subject: string | null, replaceKey: string | null) =>
  ({
    request: {
      identity: sendIdentitySchema.parse({ tenant: T1, source: 'demo.things', eventId }),
      event: eventFactsSchema.parse({
        type: 'changed',
        subject,
        at: at(0),
        content: { title: `Title ${eventId}`, body: '', locator: null },
        replaceKey,
        renotify: false,
        named: [],
        origin: null,
      }),
    },
    type: { defaults: { person: 'weak', agent: 'off' }, external: false },
    defaults: {
      person: { channel: channelNameSchema.parse('in-app'), minLevel: 'weak' },
      agent: null,
    },
    now: at(1),
  }) satisfies AcceptCommand

function committed<T>(answer: StoreAnswer<T>): T {
  assert.equal(answer.kind, 'committed')
  return (answer as Extract<StoreAnswer<T>, { kind: 'committed' }>).value
}

function value<T>(read: StoreRead<T>): T {
  assert.equal(read.kind, 'read')
  return (read as Extract<StoreRead<T>, { kind: 'read' }>).value
}

export const inboxEntryCases: readonly StoreConformanceCase[] = [
  {
    name: 'an inbox entry and its view carry the place the source gave, and none when it gave none',
    async run(create) {
      const store = await create()
      const plain = command('plain', null, null)
      const given = (eventId: string, place: string | null) => {
        const { request, ...rest } = command(eventId, null, null)
        return { ...rest, request: { ...request, event: { ...request.event, place } } }
      }
      committed(await store.accept(T1, plain))
      committed(await store.accept(T1, given('here', 'ses_1')))
      committed(await store.accept(T1, given('nowhere', null)))
      const query = { recipient: PERSON, filter: 'all', after: null, limit: 10 } as const
      const boxed = value(await store.box(T1, query))
      assert.deepEqual(
        boxed.entries.map(entry => entry.place),
        [null, 'ses_1', null],
      )
      const ref = { recipient: PERSON, identity: given('here', 'ses_1').request.identity }
      assert.equal(value(await store.notification(T1, ref))?.place, 'ses_1')
    },
  },
  {
    name: 'an inbox entry carries the object and the replace key of its event, and so does a view',
    async run(create) {
      const store = await create()
      const about = command('about', 'ses_1', 'k')
      committed(await store.accept(T1, about))
      committed(await store.accept(T1, command('plain', null, null)))
      const query = { recipient: PERSON, filter: 'all', after: null, limit: 10 } as const
      const boxed = value(await store.box(T1, query))
      const told = [
        { subject: 'ses_1', replaceKey: 'k' },
        { subject: null, replaceKey: null },
      ]
      assert.deepEqual(
        boxed.entries.map(({ subject, replaceKey }) => ({ subject, replaceKey })),
        told,
      )
      const ref = { recipient: PERSON, identity: about.request.identity }
      const view = value(await store.notification(T1, ref))
      assert.deepEqual(view && { subject: view.subject, replaceKey: view.replaceKey }, told[0])
    },
  },
]
