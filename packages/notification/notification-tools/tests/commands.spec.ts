import { describe, expect, it } from 'vitest'
import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import { tieredDefaults } from '@omne-harness/notification-contract'
import { answerNotifications, type NotificationCallSource } from '@omne-harness/notification-tools'
import { NOW, POSTS, TENANT, agent, author, caller, domain, person, unattached } from './world.ts'

const post = (id: string, more: object = {}) => ({ id, title: `Title ${id}`, ...more })
const changed = { source: 'demo.things', type: 'changed' }

const POSTS_AWAY =
  'Notifications send broke inside: the notification services do not take the source or the type posts of agents go under. This is a fault of the tool, not of your call. Nothing was done.'
const RESTORE_FIRST =
  'did not run: the notification is already done or dismissed. First take that back with Notifications restore, if it is not settled after all. Then send the same call again.'
const SILENT =
  'broke inside: the notification services do not answer now. This is a fault of the tool, not of your call. Nothing was done.'
const SOURCE_AWAY =
  'broke inside: this source and type are not registered now, or the notification services do not answer; Notifications sources lists what is there. This is a fault of the tool, not of your call. Nothing was done.'
const NOT_SET_UP =
  'did not run: notifications are not set up for this session. Sending it again will not help. Instead: go on without them, and tell the person.'

describe('send', () => {
  it('posts to the owner as the calling agent, from the source and at the depth of the call', async () => {
    const d = domain()
    const a = caller(d, 'a1', { causalDepth: async () => 2 })
    const sent = await a.ok(
      'send',
      post('p1', { body: 'B', locator: { kind: 'session', ref: 's-1' } }),
    )
    expect(sent).toEqual({
      head: 'done Notifications send',
      value: { id: 'p1', recipients: [person], recalled: false },
    })
    const [entry] = await d.boxOf(person)
    expect(entry).toMatchObject({
      source: POSTS.source,
      type: POSTS.types.routine,
      title: 'Title p1',
    })
    const stored = d.store.facts(d.owner.tenant).sends.values().next().value!
    expect(stored.event).toMatchObject({
      subject: 'a1',
      place: 'talk-1',
      at: NOW,
      named: [person],
      origin: { emitter: agent('a1'), depth: 2 },
      content: { body: 'B', locator: { kind: 'session', ref: 's-1' } },
      replaceKey: null,
      renotify: false,
    })
    expect(stored.identity.tenant).toBe(TENANT)
    expect(await d.boxOf(agent('a1'))).toEqual([])
  })

  it.each([
    [{}, 'routine'],
    [{ type: 'routine' }, 'routine'],
    [{ type: 'urgent' }, 'urgent'],
  ] as const)('a post with %o is of the %s type the application bound', async (more, type) => {
    const d = domain()
    await caller(d, 'a1').ok('send', post('p1', more))
    const stored = d.store.facts(d.owner.tenant).sends.values().next().value!
    expect(stored.event.type).toBe(POSTS.types[type])
  })

  it('a type that is neither urgent nor routine is refused before the domain is asked', async () => {
    const d = domain()
    const failure = await caller(d, 'a1').failure('send', post('p1', { type: 'post' }))
    expect(failure).toBe(
      'Notifications send did not run: one thing to correct. type: it takes one of "urgent", "routine"; you gave "post".',
    )
    expect(d.store.commits()).toBe(0)
  })

  it('the same id again is the same post; the same id with other content is a conflict', async () => {
    const d = domain()
    const a = caller(d)
    await a.ok('send', post('p1'))
    expect(await a.ok('send', post('p1'))).toMatchObject({ value: { recalled: true } })
    expect(await d.boxOf(person)).toHaveLength(1)
    const failure = await a.failure('send', post('p1', { title: 'Other' }))
    expect(failure).toBe(
      'Notifications send did not run: one thing to correct. id: a post with other content has it already; give this one an id of its own; you gave "p1".',
    )
    expect(await d.boxOf(person)).toHaveLength(1)
  })

  it('two agents that pick the same id and the same replace key do not meet', async () => {
    const d = domain()
    const one = caller(d, 'a1')
    const two = caller(d, 'a2')
    await one.ok('send', post('daily', { replace: 'report' }))
    expect(
      await two.ok('send', post('daily', { replace: 'report', title: 'Other' })),
    ).toMatchObject({
      value: { recalled: false },
    })
    expect(await d.boxOf(person, 'unresolved')).toHaveLength(2)
    await one.ok('send', post('daily-2', { replace: 'report' }))
    const live = (await d.boxOf(person)).filter(entry => entry.marks.supersededBy === null)
    expect(live.map(entry => entry.title).sort()).toEqual(['Other', 'Title daily-2'])
  })

  it('reaches an agent that subscribed to the poster, and never the poster itself', async () => {
    const d = domain()
    const reader = caller(d, 'a2')
    await reader.ok('subscribe', {
      source: POSTS.source,
      type: POSTS.types.routine,
      level: 'strong',
      scope: { kind: 'subject', equals: 'a1' },
    })
    await caller(d, 'a1').ok('subscribe', {
      source: POSTS.source,
      type: POSTS.types.routine,
      level: 'strong',
    })
    expect(await caller(d, 'a1').ok('send', post('p1'))).toMatchObject({
      value: { recipients: [person, agent('a2')] },
    })
  })

  it.each([
    ['cannot be told', async (): Promise<undefined> => undefined],
    ['throws', (): Promise<undefined> => Promise.reject(new Error('history is away'))],
  ] as const)('a post from a turn whose depth %s sends nothing', async (_label, causalDepth) => {
    const d = domain()
    const failure = await caller(d, 'a1', { causalDepth }).failure('send', post('p1'))
    expect(failure).toBe(
      'Notifications send broke inside: how deep this turn stands in a chain of notifications cannot be read now. This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect(d.store.commits()).toBe(0)
  })

  it.each([
    [
      { causalDepth: async () => 4 },
      post('p1'),
      'Notifications send did not run: this turn was woken by a chain of notifications that is at its limit, so nothing is posted from it. Sending it again will not help. Instead: say it in your reply.',
    ],
    [
      {},
      post('p1', { body: 'x'.repeat(1001) }),
      'Notifications send did not run: one thing to correct. body: it takes at most 1000 characters; put the rest where locator can point to; you gave 1001 characters.',
    ],
    [
      { posts: { source: 'agent.posts', types: { urgent: 'nope', routine: 'nope' } } },
      post('p1'),
      POSTS_AWAY,
    ],
    [{ posts: { ...POSTS, source: 'Not A Source' } }, post('p1'), POSTS_AWAY],
  ] as const)(
    'a post the domain refuses says what to do about it',
    async (source, params, text) => {
      const d = domain()
      const failure = await caller(d, 'a1', source).failure('send', params)
      expect(failure).toBe(text)
      expect(await d.boxOf(person)).toEqual([])
    },
  )

  it('after an unknown result the same post again is recalled, not posted twice', async () => {
    const d = domain()
    const a = caller(d)
    d.store.fail('unknown-applied')
    const failure = await a.failure('send', post('p1'))
    expect(failure).toBe(
      'Notifications send: whether the post was accepted is not known. Send the same call again, unchanged: what took effect is recalled, not done twice.',
    )
    expect(await a.ok('send', post('p1'))).toMatchObject({ value: { recalled: true } })
    expect(await d.boxOf(person)).toHaveLength(1)
    d.store.fail('unknown-lost')
    expect(await a.failure('send', post('p2'))).toContain('is not known')
    expect(await a.ok('send', post('p2'))).toMatchObject({ value: { recalled: false } })
  })
})

describe('sent', () => {
  it('says whether a post was accepted and how each recipient disposed it', async () => {
    const d = domain()
    const a = caller(d)
    expect(await a.ok('sent', { id: 'p1' })).toEqual({
      head: 'done Notifications sent',
      value: { id: 'p1', accepted: false },
    })
    await a.ok('send', post('p1'))
    const [entry] = await d.boxOf(person)
    await d.faces.inbox.mark(d.owner, { recipient: person, identity: entry!.identity }, 'done')
    expect(await a.ok('sent', { id: 'p1' })).toEqual({
      head: 'done Notifications sent',
      value: {
        id: 'p1',
        accepted: true,
        recipients: [{ recipient: person, seen: false, state: 'done' }],
      },
    })
    expect(await caller(d, 'a2').ok('sent', { id: 'p1' })).toMatchObject({
      value: { accepted: false },
    })
  })
})

describe('the inbox of the calling agent', () => {
  async function withTwo() {
    const d = domain()
    const a = caller(d)
    await d.emit('e1', { named: [a.self] })
    await d.emit('e2', { named: [a.self, person] })
    return { d, a }
  }
  const ref = (event: string) => ({ source: 'demo.things', event })

  it('lists its own notifications and continues after a page', async () => {
    const { a } = await withTwo()
    const first = await a.ok('inbox', { limit: 1 })
    expect(first).toEqual({
      head: 'done Notifications inbox',
      value: {
        notifications: [
          {
            source: 'demo.things',
            event: 'e1',
            sequence: 2,
            type: 'changed',
            title: 'Title e1',
            level: 'weak',
            why: { kind: 'named' },
            acceptedAt: NOW,
            seen: false,
            state: 'unresolved',
          },
        ],
        after: 2,
      },
    })
    expect(await a.ok('inbox', { after: 2 })).toMatchObject({
      value: { notifications: [{ event: 'e2' }], after: null },
    })
  })

  it('snoozes one for some minutes, shows the time in the inbox, and takes it back', async () => {
    const { a } = await withTwo()
    const later = new Date(Date.parse(NOW) + 90 * 60_000).toISOString()
    expect(await a.ok('snooze', { ...ref('e1'), minutes: 90 })).toEqual({
      head: 'done Notifications snooze',
      value: { snoozedUntil: later, recalled: false },
    })
    expect(await a.ok('snooze', { ...ref('e1'), minutes: 90 })).toMatchObject({
      value: { recalled: true },
    })
    expect(await a.ok('inbox')).toMatchObject({
      value: { notifications: [{ event: 'e1', snoozedUntil: later }, { event: 'e2' }] },
    })
    expect(await a.ok('read', ref('e1'))).toMatchObject({ value: { snoozedUntil: later } })
    expect(await a.ok('snooze', { ...ref('e1'), clear: true })).toMatchObject({
      value: { snoozedUntil: null, recalled: false },
    })
    expect(await a.ok('read', ref('e1'))).not.toHaveProperty('value.snoozedUntil')
    const misfit = 'the arguments: give minutes, or clear: true, one of the two; you gave '
    for (const params of [{}, { minutes: 5, clear: true }, { clear: false }])
      expect(await a.failure('snooze', { ...ref('e1'), ...params })).toContain(misfit)
    expect(await a.failure('snooze', { ...ref('e1'), minutes: 43_201 })).toContain(
      'minutes: it takes at most 43200; you gave 43201.',
    )
    await a.ok('done', ref('e1'))
    expect(await a.failure('snooze', { ...ref('e1'), minutes: 5 })).toBe(
      `Notifications snooze ${RESTORE_FIRST}`,
    )
  })

  it('reads one in full, resolves it, and takes that back', async () => {
    const { a } = await withTwo()
    expect(await a.ok('read', ref('e1'))).toMatchObject({
      head: 'done Notifications read',
      value: { event: 'e1', subject: 'repo/a', body: 'Body e1', locator: null, seen: false },
    })
    expect(await a.ok('done', ref('e1'))).toEqual({
      head: 'done Notifications done',
      value: { state: 'done', recalled: false },
    })
    expect(await a.ok('done', ref('e1'))).toMatchObject({ value: { recalled: true } })
    expect(await a.ok('inbox')).toMatchObject({ value: { notifications: [{ event: 'e2' }] } })
    expect(await a.ok('inbox', { filter: 'all' })).toMatchObject({
      value: { notifications: [{ event: 'e1', state: 'done' }, { event: 'e2' }] },
    })
    expect(await a.failure('dismiss', ref('e1'))).toBe(`Notifications dismiss ${RESTORE_FIRST}`)
    expect(await a.ok('restore', ref('e1'))).toMatchObject({ value: { state: 'unresolved' } })
    expect(await a.ok('dismiss', ref('e1'))).toMatchObject({ value: { state: 'dismissed' } })
  })

  it('cannot read or resolve what is in another inbox', async () => {
    const { d, a } = await withTwo()
    const other = caller(d, 'a2')
    for (const command of ['read', 'done', 'dismiss', 'restore'])
      expect(await other.failure(command, ref('e2'))).toBe(
        `Notifications ${command} did not run: one thing to correct. event: your inbox has no such notification; Notifications inbox lists them; you gave "e2".`,
      )
    expect(await other.ok('inbox', { filter: 'all' })).toMatchObject({
      value: { notifications: [] },
    })
    expect((await d.boxOf(person))[0]!.marks.resolved).toBeNull()
    expect((await d.boxOf(a.self)).map(entry => entry.marks.resolved)).toEqual([null, null])
  })

  it('names a notification that a newer one replaced', async () => {
    const d = domain()
    const a = caller(d)
    await d.emit('r1', { named: [a.self], replaceKey: 'k' })
    await d.emit('r2', { named: [a.self], replaceKey: 'k' })
    expect(await a.failure('done', ref('r1'))).toBe(
      'Notifications done did not run: a newer notification replaced this one. Sending it again will not help. Instead: Notifications read of this one names the newer in supersededBy; act on that.',
    )
    expect(await a.ok('read', ref('r1'))).toMatchObject({
      value: { state: 'superseded', supersededBy: { source: ref('r2').source, event: 'r2' } },
    })
  })
})

describe('sources and subscriptions', () => {
  it('lists what an agent can subscribe to', async () => {
    const d = domain()
    const listed = await caller(d).ok('sources')
    expect(listed.head).toBe('done Notifications sources')
    expect(listed.value.sources.map((source: { source: string }) => source.source)).toEqual([
      'agent.posts',
      'demo.things',
    ])
    expect(listed.value.sources[1]).toEqual({
      source: 'demo.things',
      label: 'Demo',
      types: [
        expect.objectContaining({ type: 'for-people', agentsMaySubscribe: false }),
        {
          type: 'changed',
          label: 'Label of changed',
          description: 'A thing changed.',
          kind: 'event',
          subject: { presence: 'optional', hint: 'a repository path' },
          agentsMaySubscribe: true,
          agentDefault: 'off',
        },
        {
          type: 'by-service',
          label: 'Label of by-service',
          description: 'A thing by-service.',
          kind: 'event',
          subject: { presence: 'optional', hint: 'a repository path' },
          agentsMaySubscribe: true,
          agentDefault: 'off',
          attributes: [{ name: 'service', label: 'Service', atSource: true }],
        },
      ],
    })
  })

  it('subscribes with a filter beside a subscription without one, is reached only when it holds, and removes it by the same filter', async () => {
    const d = domain()
    const a = caller(d)
    const kind = { source: 'demo.things', type: 'by-service' }
    const filter = { service: { equals: 'billing' } }
    await a.ok('subscribe', { ...kind, level: 'strong', filter })
    await a.ok('subscribe', { ...kind, level: 'off' })
    const listed = await a.ok('subscriptions')
    expect(
      listed.value.subscriptions.map((each: { level: string; filter?: unknown }) => [
        each.level,
        each.filter,
      ]),
    ).toEqual([
      ['strong', filter],
      ['off', undefined],
    ])
    await d.emit('e-auth', { type: 'by-service' as never, attributes: { service: 'auth' } })
    await d.emit('e-bill', { type: 'by-service' as never, attributes: { service: 'billing' } })
    const inbox = await a.ok('inbox')
    expect(
      inbox.value.notifications.map((each: { event: string; why: unknown }) => [
        each.event,
        each.why,
      ]),
    ).toEqual([['e-bill', { kind: 'subscription', scope: { kind: 'all' }, filter, note: null }]])
    expect(await a.ok('unsubscribe', { ...kind, filter })).toEqual({
      head: 'done Notifications unsubscribe',
      value: { recalled: false },
    })
    const left = await a.ok('subscriptions')
    expect(left.value.subscriptions.map((each: { level: string }) => each.level)).toEqual(['off'])
  })

  it('sets a subscription with its call as the creator, lists it, and returns it to the default', async () => {
    const d = domain()
    const a = caller(d)
    const set = {
      ...changed,
      level: 'strong',
      scope: { kind: 'subject-prefix', prefix: 'repo/' },
      note: 'watch',
    }
    const stored = {
      ...changed,
      scope: set.scope,
      level: 'strong',
      note: 'watch',
      term: { kind: 'standing' },
      creator: {
        kind: 'agent',
        actorRef: 'a1',
        originatingSessionRef: 'a1',
        originatingCallRef: 'call-of-a1',
      },
      expired: false,
    }
    expect(await a.ok('subscribe', set)).toEqual({
      head: 'done Notifications subscribe',
      value: { ...stored, recalled: false },
    })
    expect(await a.ok('subscribe', set)).toMatchObject({ value: { recalled: true } })
    expect(await a.ok('subscriptions')).toEqual({
      head: 'done Notifications subscriptions',
      value: { subscriptions: [stored] },
    })
    expect(await caller(d, 'a2').ok('subscriptions')).toMatchObject({
      value: { subscriptions: [] },
    })
    await d.emit('e1')
    expect(await a.ok('inbox')).toMatchObject({
      value: { notifications: [{ event: 'e1', level: 'strong' }] },
    })
    const key = { ...changed, scope: set.scope }
    expect(await a.ok('unsubscribe', key)).toEqual({
      head: 'done Notifications unsubscribe',
      value: { recalled: false },
    })
    expect(await a.ok('unsubscribe', key)).toMatchObject({ value: { recalled: true } })
    expect(await a.ok('subscriptions')).toMatchObject({ value: { subscriptions: [] } })
  })

  it('hands the service the reference of its call, which names its creator, and waits for nobody', async () => {
    const d = domain()
    await caller(d, 'a1').ok('subscribe', { ...changed, level: 'weak' })
    expect(d.creators.asked.map(context => context.call)).toEqual(['call-of-a1'])
  })

  it('a call whose creator cannot be named writes nothing', async () => {
    const d = domain()
    d.creators.set(null)
    expect(await caller(d).failure('subscribe', { ...changed, level: 'weak' })).toBe(
      `Notifications subscribe ${SOURCE_AWAY}`,
    )
    expect(d.store.commits()).toBe(0)
  })

  it('subscribes to everything of a type, standing, when scope and term are left out', async () => {
    const d = domain()
    expect(await caller(d).ok('subscribe', { ...changed, level: 'weak' })).toMatchObject({
      value: { scope: { kind: 'all' }, term: { kind: 'standing' }, note: null },
    })
    expect(await caller(d).ok('unsubscribe', changed)).toMatchObject({ value: { recalled: false } })
  })

  it.each([
    [
      { source: 'demo.things', type: 'for-people', level: 'weak' },
      'Notifications subscribe did not run: agents cannot subscribe to this event type. Sending it again will not help. Instead: Notifications sources says which types agentsMaySubscribe to.',
    ],
    [
      { ...changed, level: 'weak', term: { kind: 'until', at: '2026-11-18T05:00:00.000Z' } },
      'Notifications subscribe did not run: one thing to correct. term: its until instant is already past; you gave {"kind":"until","at":"2026-11-18T05:00:00.000Z"}.',
    ],
    [
      { source: 'Not A Source', type: 'changed', level: 'weak' },
      'Notifications subscribe did not run: one thing to correct. source: there is no such source; Notifications sources lists them; you gave "Not A Source".',
    ],
    [
      { ...changed, level: 'weak', filter: { service: { equals: 'billing' } } },
      'Notifications subscribe did not run: one thing to correct. filter: it names an attribute this event type does not have; Notifications sources lists its attributes; you gave {"service":{"equals":"billing"}}.',
    ],
  ])('a subscription the domain refuses says what to do about it', async (params, text) => {
    const d = domain()
    expect(await caller(d).failure('subscribe', params)).toBe(text)
    expect(d.store.commits()).toBe(0)
  })
})

describe('a call that cannot reach the notification services', () => {
  const READS = ['sent', 'inbox', 'read', 'sources', 'subscriptions'] as const
  const WRITES = [
    'send',
    'done',
    'dismiss',
    'restore',
    'snooze',
    'subscribe',
    'unsubscribe',
    'strategy',
  ] as const
  const PARAMS: Record<(typeof READS)[number] | (typeof WRITES)[number], object> = {
    send: post('p1'),
    sent: { id: 'p1' },
    inbox: {},
    read: { source: 'demo.things', event: 'e1' },
    done: { source: 'demo.things', event: 'e1' },
    dismiss: { source: 'demo.things', event: 'e1' },
    restore: { source: 'demo.things', event: 'e1' },
    snooze: { source: 'demo.things', event: 'e1', minutes: 60 },
    sources: {},
    subscriptions: {},
    subscribe: { ...changed, level: 'weak' },
    unsubscribe: changed,
    strategy: { action: 'default' },
  }
  const ALL = [...READS, ...WRITES]

  it('the two lists name every command but help', () => {
    const { definition } = author()
    if (definition.kind !== 'commands') throw new Error('commands')
    expect([...ALL, 'help'].sort()).toEqual(definition.commands.map(item => item.name).sort())
  })

  const UNREACHED: readonly (readonly [string, Partial<NotificationCallSource> | null, string])[] =
    [
      ['no services attached to the call', null, NOT_SET_UP],
      ['services that are not there', { faces: () => undefined }, SILENT],
      ['a context that cannot be read', { context: async () => undefined }, SILENT],
      ['a context that throws', { context: () => Promise.reject(new Error('down')) }, SILENT],
    ]

  it.each(UNREACHED)('%s: every command says so and asks nothing', async (_label, source, text) => {
    const d = domain()
    const a = caller(d, 'a1', source ?? {})
    for (const command of ALL) {
      const parsed = author().decode(command, PARAMS[command])
      if ('failure' in parsed) throw new Error(command)
      const answer =
        source === null
          ? await answerNotifications(parsed.ok as never, unattached())
          : await a.run(command, PARAMS[command])
      if (!('failure' in answer)) throw new Error(command)
      expect(callFailureText(command, answer.failure as CallFailure)).toBe(`${command} ${text}`)
    }
    expect(d.authority.asked()).toEqual([])
    expect(d.store.commits()).toBe(0)
  })

  it('a context of another tenant, or one that is not an agent, is refused before any service is asked', async () => {
    const d = domain()
    const foreign = caller(d, 'a1', {
      context: async () => d.contextOf({ kind: 'agent', recipient: agent('a1') }, 't2'),
    })
    const owner = caller(d, 'a1', { context: async () => d.owner })
    for (const a of [foreign, owner])
      for (const command of ALL)
        expect(await a.failure(command, PARAMS[command])).toBe(
          `Notifications ${command} did not run: this call does not act for an agent of this tenant. Nothing in this call changes that: take another way, or tell the person.`,
        )
    expect(d.authority.asked()).toEqual([])
  })

  it('facts that cannot be read are said to be so, never an empty answer', async () => {
    for (const command of [
      'sent',
      'inbox',
      'read',
      'subscriptions',
      'subscribe',
      'unsubscribe',
    ] as const) {
      const d = domain()
      d.store.fail('read-unavailable')
      expect(await caller(d).failure(command, PARAMS[command])).toBe(
        `Notifications ${command} ${command === 'subscribe' ? SOURCE_AWAY : SILENT}`,
      )
      expect(d.store.commits()).toBe(0)
    }
  })

  it('what the authority denies is a failure, and a hidden notification is not found', async () => {
    const d = domain()
    d.authority.answer(() => 'denied')
    const a = caller(d)
    for (const command of [
      'send',
      'sent',
      'sources',
      'subscriptions',
      'subscribe',
      'unsubscribe',
    ] as const)
      expect(await a.failure(command, PARAMS[command])).toBe(
        `Notifications ${command} did not run: this session may not do that with notifications. Nothing in this call changes that: take another way, or tell the person.`,
      )
    for (const command of ['inbox', 'read', 'done'] as const)
      expect(await a.failure(command, PARAMS[command])).toContain('your inbox has no such')
    d.authority.answer(() => 'unavailable')
    expect(await a.failure('inbox')).toBe(`Notifications inbox ${SILENT}`)
  })

  it('services that throw: a read did nothing, a write has an unknown result', async () => {
    const d = domain()
    const thrower = new Proxy({}, { get: () => async () => Promise.reject(new Error('down')) })
    const broken = new Proxy({}, { get: () => thrower })
    const a = caller(d, 'a1', { faces: () => broken as never })
    for (const command of READS)
      expect(await a.failure(command, PARAMS[command])).toBe(`Notifications ${command} ${SILENT}`)
    for (const command of WRITES)
      expect(await a.failure(command, PARAMS[command])).toMatch(
        command === 'snooze'
          ? /snoozed is not known\. Look with Notifications read before/u
          : /is not known\. Send the same call again, unchanged/u,
      )
  })
})

describe('strategy', () => {
  const held = { ...tieredDefaults(60), holdWhenBusy: true }

  it('shows the default, sets one of the same shape, recalls the same one, and returns to the default', async () => {
    const a = caller(domain())
    expect(await a.ok('strategy', { action: 'show' })).toEqual({
      head: 'done Notifications strategy',
      value: {
        chosen: false,
        kind: 'notification.tiered',
        params: tieredDefaults(60),
        revision: 0,
      },
    })
    const set = await a.ok('strategy', { action: 'set', params: held })
    expect(set.value).toEqual({
      chosen: true,
      kind: 'notification.tiered',
      params: held,
      revision: 1,
      recalled: false,
    })
    expect((await a.ok('strategy', { action: 'set', params: held })).value).toMatchObject({
      revision: 1,
      recalled: true,
    })
    expect((await a.ok('strategy', { action: 'show' })).value).toMatchObject({ chosen: true })
    expect((await a.ok('strategy', { action: 'default' })).value).toEqual({
      chosen: false,
      kind: 'notification.tiered',
      params: tieredDefaults(60),
      revision: 2,
      recalled: false,
    })
  })

  it('is about the calling agent only: another agent still has the default', async () => {
    const d = domain()
    await caller(d, 'a1').ok('strategy', { action: 'set', params: held })
    expect((await caller(d, 'a2').ok('strategy', { action: 'show' })).value).toMatchObject({
      chosen: false,
      revision: 0,
    })
  })

  it('refuses params the kind cannot use with its words, a kind that is not there, and fields that do not fit the action', async () => {
    const a = caller(domain())
    expect(await a.failure('strategy', { action: 'set', params: { ...held, strong: 1 } })).toMatch(
      /^Notifications strategy did not run: one thing to correct\. params: strong/u,
    )
    expect(
      await a.failure('strategy', { action: 'set', kind: 'nope.kind', params: held }),
    ).toContain(
      'kind: there is no such strategy; notification.tiered is one; you gave "nope.kind".',
    )
    for (const params of [
      { action: 'set' },
      { action: 'show', params: held },
      { action: 'default', kind: 'notification.tiered' },
    ])
      expect(await a.failure('strategy', params)).toContain(
        'the arguments: set takes params and may take kind; show and default take neither',
      )
    expect((await a.ok('strategy', { action: 'show' })).value).toMatchObject({ revision: 0 })
  })

  it('shows the wake ceiling the owner set, and is refused a strategy that can wake more often, with the ceiling in the words', async () => {
    const d = domain()
    const a = caller(d)
    const ceiling = { windowMs: 3_600_000, max: 1 }
    expect(await d.subscriptions.setCeiling(d.owner, a.self, ceiling)).toMatchObject({
      kind: 'done',
    })
    expect((await a.ok('strategy', { action: 'show' })).value).toMatchObject({ ceiling })
    expect(await a.failure('strategy', { action: 'set', params: tieredDefaults(60) })).toBe(
      'Notifications strategy did not run: this can wake you more often than the 1 per 60 minutes the owner allows. Put strong ones into a batch, or give a rate within that; only the owner can raise it.',
    )
    const batched = { ...tieredDefaults(60), strong: { kind: 'batch', batch: 'beat' } }
    expect((await a.ok('strategy', { action: 'set', params: batched })).value).toMatchObject({
      chosen: true,
      ceiling,
    })
  })
})
