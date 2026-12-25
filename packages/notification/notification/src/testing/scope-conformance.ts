import assert from 'node:assert/strict'
import {
  channelNameSchema,
  eventTypeNameSchema,
  sendIdentitySchema,
  sourceNameSchema,
  type EventTypeDeclaration,
  type Level,
  type RecipientRef,
  type Scope,
  type ScopeAdmission,
  type SourceDeclaration,
  type SourceLookup,
} from '@omne-harness/notification-contract'
import { createSourceRegistry, type NotificationSources } from '../registries.ts'
import { createSending } from '../sending.ts'
import type { NotificationStore, StoreRead } from '../store.ts'
import { createSubscriptions } from '../subscriptions.ts'
import { BUILTIN_ID } from '../transactions/destinations.ts'
import { context, fakeAuthority, fakeClock, fakeCreators } from './fakes.ts'
import { DEFAULTS, type StoreConformanceCase } from './store-conformance.ts'

const SOURCE = sourceNameSchema.parse('demo.rooms')
const PLAIN = sourceNameSchema.parse('demo.plain')
const CHANGED = eventTypeNameSchema.parse('room.changed')
const CLOSED = eventTypeNameSchema.parse('room.closed')
const ROOM = 'room-1'
const PERSON: RecipientRef = { kind: 'person' }
const agent = (ref: string): RecipientRef => ({ kind: 'agent', ref })
const ON_ROOM: Scope = { kind: 'subject', equals: ROOM }
const ALL: Scope = { kind: 'all' }

function eventType(name: typeof CHANGED, level: Level): EventTypeDeclaration {
  return {
    name,
    label: name,
    description: `A room ${name}.`,
    kind: { kind: 'event' },
    subject: { presence: 'required', hint: 'a room' },
    subscribable: ['person', 'agent'],
    nameable: ['person', 'agent'],
    defaults: { person: level, agent: level },
    external: false,
  }
}

function value<T>(read: StoreRead<T>): T {
  assert.equal(read.kind, 'read')
  return (read as Extract<StoreRead<T>, { kind: 'read' }>).value
}

type Admit = (scope: string) => ScopeAdmission | Promise<ScopeAdmission>

/** The domain over one store: a source whose rooms close, the services and what a case reads back. */
type Options = Readonly<{ closing?: Level; admitTimeoutMs?: number | 'default' }>
type Lookup = (call: number) => SourceLookup | 'throw' | null

async function rooms(create: () => Promise<NotificationStore>, options: Options = {}) {
  const store = await create()
  const ctx = context()
  const clock = fakeClock()
  const asked: string[] = []
  let admit: Admit = () => 'open'
  const registry = createSourceRegistry()
  const declared = (scoped: boolean): SourceDeclaration => ({
    name: SOURCE,
    label: 'Rooms',
    types: [eventType(CHANGED, 'off'), eventType(CLOSED, options.closing ?? 'strong')],
    ...(scoped && {
      scopes: {
        closing: CLOSED,
        async admit(_tenant: unknown, scope: string) {
          asked.push(scope)
          return admit(scope)
        },
      },
    }),
  })
  let withdraw = registry.register(declared(true))
  registry.register({ name: PLAIN, label: 'Plain', types: [eventType(CHANGED, 'off')] })
  let hook: Lookup = () => null
  let calls = 0
  const sources: NotificationSources = {
    lookup(name, tenant) {
      const hooked = hook((calls += 1))
      if (hooked === 'throw') throw new Error('the sources cannot be read')
      return hooked ?? registry.lookup(name, tenant)
    },
    list: tenant => registry.list(tenant),
  }
  const authority = fakeAuthority()
  const limits = { bodyLength: 1000, causalDepth: 3 }
  const wakes: string[] = []
  const deps = { authority, store, sources, clock, defaults: DEFAULTS }
  const sending = createSending({ ...deps, limits, accepted: tenant => wakes.push(tenant) })
  const creators = fakeCreators()
  const beatRange = { min: 5, max: 1440 }
  const timeout = options.admitTimeoutMs ?? 20
  const admitTimeoutMs = timeout === 'default' ? {} : { admitTimeoutMs: timeout }
  const subscriptions = createSubscriptions({ ...deps, creators, beatRange, ...admitTimeoutMs })
  const identity = (eventId: string, source = SOURCE) =>
    sendIdentitySchema.parse({ tenant: 't1', source, eventId })
  const content = (title: string) => ({ title, body: '', locator: null })
  const at = clock.now()
  return {
    store,
    ctx,
    clock,
    asked,
    wakes,
    identity,
    sending,
    subscriptions,
    answer(next: Admit) {
      admit = next
    },
    lookups(next: Lookup) {
      calls = 0
      hook = next
    },
    redeclare(scoped: boolean) {
      withdraw()
      withdraw = registry.register(declared(scoped))
    },
    subscribe: (
      recipient: RecipientRef,
      scope: Scope = ON_ROOM,
      level: Level = 'strong',
      source = SOURCE,
    ) =>
      subscriptions.set(ctx, {
        recipient,
        source,
        type: CHANGED,
        scope,
        level,
        note: null,
        term: { kind: 'standing' },
      }),
    unsubscribe: (recipient: RecipientRef) =>
      subscriptions.remove(ctx, { recipient, source: SOURCE, type: CHANGED, scope: ON_ROOM }),
    close: (eventId = 'closed-1', scope = ROOM) =>
      sending.closeScope(ctx, {
        identity: identity(eventId),
        scope,
        at,
        content: content(eventId),
      }),
    send: (eventId: string, subject = ROOM, source = SOURCE, named: RecipientRef[] = []) =>
      sending.send(ctx, {
        identity: identity(eventId, source),
        event: {
          type: CHANGED,
          subject,
          at,
          content: content(eventId),
          replaceKey: null,
          renotify: false,
          named,
          origin: null,
        },
      }),
    prune: (recipient: RecipientRef, scopes: readonly string[] = [ROOM]) =>
      sending.prune(ctx, { source: SOURCE, recipient, scopes }),
    async box(recipient: RecipientRef) {
      const query = { recipient, filter: 'all', after: null, limit: 50 } as const
      return value(await store.box(ctx.tenant, query)).entries.map(entry => [
        entry.identity.eventId,
        entry.level,
        entry.marks.supersededBy?.eventId ?? null,
      ])
    },
    async subscribed(recipient: RecipientRef, withSource = false) {
      const found = value(await store.subscriptions(ctx.tenant, recipient))
      return found.map(each =>
        withSource ? [each.source, each.scope] : [each.type, each.scope, each.level],
      )
    },
    async view(recipient: RecipientRef, eventId = 'closed-1') {
      const ref = { recipient, identity: identity(eventId) }
      const found = value(await store.notification(ctx.tenant, ref))
      return found && [found.cause, found.external, found.acceptedAt, found.level]
    },
    unit: (eventId: string, id = BUILTIN_ID) =>
      store.formStrong(ctx.tenant, {
        destination: { recipient: PERSON, id },
        now: at,
        minIntervalMs: 0,
        listLimit: 3,
        disclosure: { kind: 'full' },
        defaults: DEFAULTS,
        only: [identity(eventId)],
      }),
  }
}

const done = <T>(value: T, recalled = false) => ({ kind: 'done', recalled, value })
const SCOPE_CLOSED = { kind: 'refused', reason: 'scope-closed' }
const UNAVAILABLE = { kind: 'basis-unavailable' }
const closedBy = (eventId: string, recipients: readonly RecipientRef[], recalled = false) =>
  done({ event: { tenant: 't1', source: SOURCE, eventId }, recipients }, recalled)
const notice = (eventId = 'closed-1') => [eventId, 'strong', null]
const A1 = agent('a1')
const A2 = agent('a2')

/** The write of a subscription as the admission and the closed scopes decide it. */
const writes: readonly StoreConformanceCase[] = [
  {
    name: 'NoAdmissionAfterRelease: a scope the source answers closed takes no subscription',
    async run(create) {
      const w = await rooms(create)
      w.answer(() => 'closed')
      assert.deepEqual(await w.subscribe(A1), SCOPE_CLOSED)
      assert.deepEqual([w.asked, await w.subscribed(A1), await w.box(A1)], [[ROOM], [], []])
    },
  },
  {
    name: 'admission: unavailable, a throw and no answer in time each write nothing',
    async run(create) {
      const w = await rooms(create)
      const answers: readonly Admit[] = [
        () => 'unavailable',
        () => Promise.reject(new Error('down')),
        () => new Promise<ScopeAdmission>(() => {}),
        () => 'perhaps' as ScopeAdmission,
      ]
      const outcomes = []
      for (const answer of answers) {
        w.answer(answer)
        outcomes.push(await w.subscribe(A1))
      }
      assert.deepEqual(outcomes, [UNAVAILABLE, UNAVAILABLE, UNAVAILABLE, UNAVAILABLE])
      assert.deepEqual(await w.subscribed(A1), [])
    },
  },
  {
    name: 'admission: a source gone or unreadable when it is asked writes nothing',
    async run(create) {
      const w = await rooms(create)
      const outcomes = []
      for (const second of [{ kind: 'absent' } as const, 'throw' as const]) {
        w.lookups(call => (call === 2 ? second : null))
        outcomes.push(await w.subscribe(A1))
      }
      assert.deepEqual(
        [outcomes, w.asked, await w.subscribed(A1)],
        [[UNAVAILABLE, UNAVAILABLE], [], []],
      )
    },
  },
  {
    name: 'admission: a source that declares no scopes is not asked, and a scope it once closed does not block',
    async run(create) {
      const w = await rooms(create)
      await w.close()
      w.redeclare(false)
      const plain = await w.subscribe(A1, ON_ROOM, 'strong', PLAIN)
      const scoped = await w.subscribe(A1)
      assert.deepEqual([plain.kind, scoped.kind, w.asked], ['done', 'done', []])
      assert.deepEqual(await w.subscribed(A1, true), [
        [PLAIN, ON_ROOM],
        [SOURCE, ON_ROOM],
      ])
    },
  },
  {
    name: 'admission: with no timeout configured, an answer that takes a while is waited for',
    async run(create) {
      const w = await rooms(create, { admitTimeoutMs: 'default' })
      w.answer(() => new Promise(resolve => setTimeout(() => resolve('open'), 30)))
      assert.equal((await w.subscribe(A1)).kind, 'done')
    },
  },
  {
    name: 'admission: a subscription to all of the source is not asked about and is written',
    async run(create) {
      const w = await rooms(create)
      w.answer(() => 'closed')
      assert.equal((await w.subscribe(A1, ALL)).kind, 'done')
      assert.deepEqual([w.asked, await w.subscribed(A1)], [[], [[CHANGED, ALL, 'strong']]])
    },
  },
  {
    name: 'write on an open scope: a new subscription is written, a second one changes it',
    async run(create) {
      const w = await rooms(create)
      assert.equal((await w.subscribe(A1)).kind, 'done')
      assert.equal((await w.subscribe(A1, ON_ROOM, 'weak')).kind, 'done')
      assert.deepEqual(
        [w.asked, await w.subscribed(A1)],
        [[ROOM, ROOM], [[CHANGED, ON_ROOM, 'weak']]],
      )
    },
  },
  {
    name: 'NoLingering: a scope closed between the admission and the write takes no subscription and owes one notice',
    async run(create) {
      const w = await rooms(create, { admitTimeoutMs: 'default' })
      w.answer(async () => {
        await w.close()
        return 'open' as const
      })
      assert.deepEqual(await w.subscribe(A1), SCOPE_CLOSED)
      assert.deepEqual([await w.subscribed(A1), await w.box(A1)], [[], [notice()]])
    },
  },
  {
    name: 'NoticeOnce: closing twice and writing twice after it leave one notice per recipient',
    async run(create) {
      const w = await rooms(create)
      await w.subscribe(A1)
      assert.deepEqual(await w.close(), closedBy('closed-1', [A1]))
      assert.deepEqual(await w.close(), closedBy('closed-1', [A1], true))
      assert.deepEqual([await w.subscribe(A1), await w.subscribe(A1)], [SCOPE_CLOSED, SCOPE_CLOSED])
      assert.deepEqual([await w.subscribe(A2), await w.subscribe(A2)], [SCOPE_CLOSED, SCOPE_CLOSED])
      assert.deepEqual([await w.box(A1), await w.box(A2)], [[notice()], [notice()]])
      const send = value(await w.store.send(w.ctx.tenant, w.identity('closed-1')))
      assert.deepEqual(send?.record.recipients, [A1, A2])
    },
  },
]

/** Unsubscribing, and the source taking subscriptions back, on an open and a closed scope. */
const removals: readonly StoreConformanceCase[] = [
  {
    name: 'unsubscribe: none on an open scope is recalled, one is removed, a closed scope is recalled',
    async run(create) {
      const w = await rooms(create)
      const none = await w.unsubscribe(A1)
      await w.subscribe(A1)
      const one = await w.unsubscribe(A1)
      await w.subscribe(A2)
      await w.close()
      const closed = await w.unsubscribe(A2)
      assert.deepEqual([none, one, closed], [done(null, true), done(null), done(null, true)])
      assert.deepEqual([await w.subscribed(A1), await w.subscribed(A2)], [[], []])
    },
  },
  {
    name: 'prune: ends the recipient’s subscriptions on the scopes named, gives no notice, keeps the rest',
    async run(create) {
      const w = await rooms(create)
      const none = await w.prune(A1)
      await w.subscribe(A1)
      await w.subscribe(A1, { kind: 'subject', equals: 'room-2' })
      await w.subscribe(A1, ALL)
      const one = await w.prune(A1)
      assert.deepEqual([none, one], [done(null, true), done(null)])
      const left = [
        [CHANGED, { kind: 'subject', equals: 'room-2' }, 'strong'],
        [CHANGED, ALL, 'strong'],
      ]
      assert.deepEqual([await w.subscribed(A1), await w.box(A1)], [left, []])
    },
  },
  {
    name: 'prune on a closed scope is recalled',
    async run(create) {
      const w = await rooms(create)
      await w.subscribe(A1)
      await w.close()
      assert.deepEqual(await w.prune(A1), done(null, true))
      assert.deepEqual(await w.box(A1), [notice()])
    },
  },
]

const filtered: readonly StoreConformanceCase[] = [
  {
    name: 'close replaces only what this scope’s subscriptions of this source brought',
    async run(create) {
      const w = await rooms(create)
      for (const scope of [ON_ROOM, { kind: 'subject', equals: 'room-2' } as const, ALL])
        await w.subscribe(PERSON, scope)
      await w.subscribe(PERSON, ON_ROOM, 'strong', PLAIN)
      await w.send('e1')
      await w.send('e2', 'room-2')
      await w.send('e3', 'room-3')
      await w.send('p1', ROOM, PLAIN)
      await w.send('e4', ROOM, SOURCE, [PERSON])
      await w.close()
      const kept = (id: string, level = 'strong') => [id, level, null]
      const box = [['e1', 'strong', 'closed-1'], kept('e2'), kept('e3'), kept('p1'), kept('e4')]
      assert.deepEqual(await w.box(PERSON), [...box, notice()])
    },
  },
  {
    name: 'close leaves what a unit of either destination held',
    async run(create) {
      const w = await rooms(create)
      const added = await w.store.destination(w.ctx.tenant, {
        kind: 'add',
        recipient: PERSON,
        channel: channelNameSchema.parse('mail'),
        address: 'p@example.test',
        minLevel: 'weak',
        defaults: DEFAULTS,
      })
      assert.equal(added.kind, 'committed')
      await w.subscribe(PERSON)
      await w.send('e1')
      const id = (added as Extract<typeof added, { kind: 'committed' }>).value.destination.id
      assert.equal((await w.unit('e1', id)).kind, 'committed')
      const held = value(await w.store.attention(w.ctx.tenant, PERSON, [w.identity('e1')], 0))
      await w.close()
      assert.deepEqual(
        [held.lastUnitAt, await w.box(PERSON)],
        [[w.clock.now()], [['e1', 'strong', null], notice()]],
      )
    },
  },
  {
    name: 'prune leaves the subscriptions of another source on the same scope',
    async run(create) {
      const w = await rooms(create)
      await w.subscribe(A1)
      await w.subscribe(A1, ON_ROOM, 'strong', PLAIN)
      assert.deepEqual(await w.prune(A1), done(null))
      assert.deepEqual(await w.subscribed(A1, true), [[PLAIN, ON_ROOM]])
    },
  },
  {
    name: 'the notice is a strong one of the scope, not external, pushed, waking the delivery; a late writer is recorded too',
    async run(create) {
      const w = await rooms(create)
      await w.subscribe(PERSON)
      await w.close()
      await w.close()
      const pushed = value(
        await w.store.pendingStrong(
          w.ctx.tenant,
          { recipient: PERSON, id: BUILTIN_ID },
          w.clock.now(),
        ),
      )
      const cause = { kind: 'subscription', scope: ON_ROOM, note: null }
      const closedAt = w.clock.now()
      w.clock.advance(60_000)
      assert.deepEqual(await w.subscribe(A2), SCOPE_CLOSED)
      const late = await w.view(A2)
      const beats = value(await w.store.delivery(w.ctx.tenant, w.clock.now())).beats
      assert.deepEqual(
        [pushed.map(entry => entry.identity.eventId), w.wakes, await w.view(PERSON), late],
        [
          ['closed-1'],
          ['t1'],
          [cause, false, closedAt, 'strong'],
          [cause, false, w.clock.now(), 'strong'],
        ],
      )
      assert.deepEqual(
        beats.map(each => each.recipient),
        [PERSON, A2],
      )
    },
  },
]

/** Closing, and the ordinary events that arrive around it. */
const closings: readonly StoreConformanceCase[] = [
  {
    name: 'close on an open scope with no subscriber records it and notifies no one',
    async run(create) {
      const w = await rooms(create)
      assert.deepEqual(await w.close(), closedBy('closed-1', []))
      assert.deepEqual(await w.box(PERSON), [])
      assert.deepEqual(await w.subscribe(A1), SCOPE_CLOSED)
    },
  },
  {
    name: 'close with another event on a closed scope changes nothing and names the first',
    async run(create) {
      const w = await rooms(create)
      await w.subscribe(A1)
      await w.close('closed-1')
      assert.deepEqual(await w.close('deleted-1'), closedBy('closed-1', [A1], true))
      assert.deepEqual(await w.box(A1), [notice()])
      const read = await w.store.send(w.ctx.tenant, w.identity('deleted-1'))
      assert.deepEqual(read, { kind: 'read', value: null })
    },
  },
  {
    name: 'NoticeExactlyToOwed: only the subscribers on the scope get the notice',
    async run(create) {
      const w = await rooms(create)
      const [a3, a4] = [agent('a3'), agent('a4')]
      await w.subscribe(A1)
      await w.subscribe(A2, ON_ROOM, 'weak')
      await w.subscribe(a4, ALL)
      assert.deepEqual(await w.close(), closedBy('closed-1', [A1, A2]))
      const boxes = [await w.box(A1), await w.box(A2), await w.box(a3), await w.box(a4)]
      assert.deepEqual(boxes, [[notice()], [notice()], [], []])
      assert.deepEqual(await w.subscribed(a4), [[CHANGED, ALL, 'strong']])
    },
  },
  {
    name: 'NoticeIsLast: the notice replaces what no unit held yet, and nothing of the scope arrives after it',
    async run(create) {
      const w = await rooms(create)
      await w.subscribe(PERSON)
      await w.send('e1')
      assert.equal((await w.unit('e1')).kind, 'committed')
      await w.send('e2')
      await w.close()
      await w.send('e3')
      const box = [['e1', 'strong', null], ['e2', 'strong', 'closed-1'], notice()]
      assert.deepEqual([await w.box(PERSON), await w.subscribed(PERSON)], [box, []])
    },
  },
  {
    name: 'a closing type that defaults to off still owes a weak notice',
    async run(create) {
      const w = await rooms(create, { closing: 'off' })
      await w.subscribe(A1)
      await w.close()
      assert.deepEqual(await w.box(A1), [['closed-1', 'weak', null]])
    },
  },
  {
    name: 'an ordinary event reaches a subscriber of an open scope and no one else',
    async run(create) {
      const w = await rooms(create)
      await w.subscribe(A1)
      await w.send('e1')
      assert.deepEqual([await w.box(A1), await w.box(A2)], [[['e1', 'strong', null]], []])
    },
  },
  {
    name: 'close is refused for an identity in use, another tenant and a source that closes no scopes',
    async run(create) {
      const w = await rooms(create)
      await w.send('e1')
      const closing = (tenant: string, source: string) => ({
        identity: { tenant, source, eventId: 'closed-1' },
        scope: ROOM,
        at: '2026-11-18T06:00:00.000Z',
        content: { title: 'closed', body: '', locator: null },
      })
      const used = await w.close('e1')
      const other = await w.sending.closeScope(w.ctx, closing('t2', SOURCE))
      const unclosable = await w.sending.closeScope(w.ctx, closing('t1', PLAIN))
      const refused = (reason: string) => ({ kind: 'refused', reason })
      const reasons = ['conflict', 'not-permitted', 'not-closable'].map(refused)
      assert.deepEqual([used, other, unclosable], reasons)
      assert.deepEqual(await w.box(PERSON), [])
    },
  },
]

/** Every implementation of the repository, under the domain, keeps the release seam's properties. */
export const scopeConformanceCases: readonly StoreConformanceCase[] = [
  ...writes,
  ...removals,
  ...filtered,
  ...closings,
]
