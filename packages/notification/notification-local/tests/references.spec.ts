import { describe, expect, it } from 'vitest'
import {
  createDelivery,
  createInbox,
  createSending,
  createSourceRegistry,
  createSubscriptions,
  createChannelRegistry,
} from '@omne-harness/notification'
import {
  context,
  createMemoryStore,
  fakeAuthority,
  fakeChannel,
  fakeClock,
  fakeCreators,
  fakeHints,
  fakeStanding,
} from '@omne-harness/notification/testing'
import {
  channelNameSchema,
  eventTypeNameSchema,
  sourceNameSchema,
  type EventTypeDeclaration,
  type RecipientRef,
  type SendRequestInput,
} from '@omne-harness/notification-contract'
import { withReferences, type References } from '../src/references.ts'

const person: RecipientRef = { kind: 'person' }
const agent = (ref: string) => ({ kind: 'agent', ref }) as const
const unavailable = { kind: 'basis-unavailable' }
const source = sourceNameSchema.parse('demo.works')

const type = (name: string, subject: EventTypeDeclaration['subject']): EventTypeDeclaration => ({
  name: eventTypeNameSchema.parse(name),
  label: name,
  description: name,
  kind: { kind: 'event' },
  subject,
  subscribable: ['person', 'agent'],
  nameable: ['person', 'agent'],
  defaults: { person: 'off', agent: 'off' },
  external: false,
})
const TYPES = [
  type('ended', { presence: 'required', hint: 'an agent', agent: true }),
  type('built', { presence: 'required', hint: 'a repository' }),
  {
    ...type('open', { presence: 'required', hint: 'a repository' }),
    kind: { kind: 'standing' as const, binding: 'demo.open' },
    defaults: { person: 'weak' as const, agent: 'off' as const },
  },
]

const event = (over: Partial<SendRequestInput['event']>): SendRequestInput['event'] => ({
  type: 'built',
  subject: 'repo/a',
  at: '2026-11-18T05:59:00.000Z',
  content: { title: 'A title', body: '', locator: null },
  replaceKey: null,
  renotify: false,
  named: [],
  origin: null,
  ...over,
})
const request = (eventId: string, over: Partial<SendRequestInput['event']> = {}) => ({
  identity: { tenant: 't1', source, eventId },
  event: event(over),
})

/** The work of `a` went on as `b`, then as `c`; `x` cannot be read, `z` is no agent anybody knows. */
function world() {
  const segments = ['a', 'b', 'c']
  const state = { reads: 0, current: 'c' }
  const references: References = {
    async kept(_tenant, ref) {
      state.reads += 1
      if (ref === 'x') return undefined
      if (ref === 'throws') throw new Error('down')
      return segments.includes(ref) ? 'a' : ref
    },
    async current(_tenant, ref) {
      if (state.current === 'throws') throw new Error('down')
      return segments.includes(ref) ? state.current : ref
    },
    leads: async (_tenant, locator) =>
      locator.kind === 'work' && segments.includes(locator.ref)
        ? { ...locator, ref: state.current }
        : locator,
  }
  const [authority, store, clock, standing] = [
    fakeAuthority(),
    createMemoryStore(),
    fakeClock(),
    fakeStanding(),
  ]
  const sources = createSourceRegistry()
  sources.register({ name: source, label: 'Works', types: TYPES })
  const channels = createChannelRegistry()
  const channel = fakeChannel('session')
  channels.register(channel)
  const defaults = {
    person: { channel: channelNameSchema.parse('in-app'), minLevel: 'weak' as const },
    agent: { channel: channelNameSchema.parse('session'), minLevel: 'weak' as const },
  }
  const common = { authority, store, sources, clock, defaults }
  const limits = { bodyLength: 1000, causalDepth: 3 }
  const own = {
    sending: createSending({ ...common, limits }),
    inbox: createInbox({ ...common, standing, pageLimit: 50 }),
    subscriptions: createSubscriptions({
      ...common,
      creators: fakeCreators(),
      beatRange: { min: 5, max: 1440 },
    }),
  }
  const delivery = createDelivery({
    ...common,
    principal: null,
    channels,
    standing,
    hints: fakeHints(),
    config: {
      listLimit: 3,
      retry: { maxAttempts: 3, backoffMs: [60_000] },
      deliverTimeoutMs: 1000,
      defaultBeatMinutes: 30,
    },
  })
  const faces = withReferences(own, references, sources)
  const owner = context('t1')
  const as = (ref: string) => ({
    ...context('t1', { kind: 'agent', recipient: agent(ref) }),
    call: 'call-1',
  })
  const system = context('t1', { kind: 'system', source })
  const subscribing = (ref: string, over: object = {}) => ({
    recipient: agent(ref),
    source,
    type: 'built',
    scope: { kind: 'all' as const },
    level: 'strong' as const,
    note: null,
    term: { kind: 'standing' as const },
    ...over,
  })
  const inboxOf = async (ref: string) => {
    const query = { recipient: agent(ref), filter: 'all', after: null, limit: 50 } as const
    const page = await faces.inbox.list(as(ref), query)
    return page.kind === 'done' ? page.value.entries : page.kind
  }
  return {
    state,
    authority,
    standing,
    faces,
    own,
    owner,
    as,
    system,
    subscribing,
    inboxOf,
    channel,
    advance: () => delivery.advance(owner.tenant),
  }
}

const eventsOf = (entries: Awaited<ReturnType<ReturnType<typeof world>['inboxOf']>>) =>
  typeof entries === 'string' ? entries : entries.map(entry => entry.identity.eventId)

describe('an agent whose work was handed on', () => {
  it('has one inbox and one set of subscriptions under any of its references; one event is one notification and one delivery', async () => {
    const { faces, as, system, subscribing, inboxOf, channel, advance } = world()
    const set = await faces.subscriptions.set(as('a'), subscribing('a'))
    expect(set).toMatchObject({ kind: 'done', value: { recipient: agent('c') } })
    expect(await faces.subscriptions.set(as('b'), subscribing('b'))).toMatchObject({
      kind: 'done',
      recalled: true,
    })
    await faces.sending.send(system, request('e1'))
    for (const ref of ['a', 'b', 'c']) {
      expect(eventsOf(await inboxOf(ref))).toEqual(['e1'])
      expect(await faces.subscriptions.list(as(ref), agent(ref))).toMatchObject({
        value: [{ recipient: agent('c'), source, type: 'built' }],
      })
    }
    await advance()
    await advance()
    expect(channel.deliveries.map(({ recipient, address }) => [recipient, address])).toEqual([
      [agent('a'), 'a'],
    ])

    const ref = { recipient: agent('c'), identity: request('e1').identity }
    expect(await faces.inbox.mark(as('c'), ref, 'done')).toMatchObject({ kind: 'done' })
    expect(await faces.inbox.read(as('b'), { ...ref, recipient: agent('b') })).toMatchObject({
      value: { marks: { resolved: { how: 'done' } } },
    })
    expect(
      await faces.subscriptions.remove(as('c'), {
        recipient: agent('c'),
        source,
        type: 'built',
        scope: { kind: 'all' },
      }),
    ).toMatchObject({ kind: 'done', recalled: false })
    expect(await faces.subscriptions.list(as('a'), agent('a'))).toMatchObject({ value: [] })
  })

  it('keeps the ceiling and the beat its owner set, and its snoozed notification', async () => {
    const { faces, as, owner, system } = world()
    const ceiling = { windowMs: 3_600_000, max: 2 }
    await faces.subscriptions.setCeiling(owner, agent('a'), ceiling)
    expect(await faces.subscriptions.strategy(as('c'), agent('c'))).toMatchObject({
      value: { ceiling },
    })
    await faces.subscriptions.setBeat(owner, agent('a'), { kind: 'every', minutes: 15 })
    expect(await faces.subscriptions.beat(as('b'), agent('b'))).toMatchObject({
      value: { kind: 'every', minutes: 15 },
    })
    await faces.sending.send(system, request('e1', { named: [agent('a')] }))
    const until = '2026-11-18T09:00:00.000Z' as never
    const ref = { recipient: agent('b'), identity: request('e1').identity }
    expect(await faces.inbox.snooze(as('b'), ref, until)).toMatchObject({ kind: 'done' })
    expect(await faces.inbox.read(as('c'), { ...ref, recipient: agent('c') })).toMatchObject({
      value: { marks: { snoozedUntil: until } },
    })
  })

  it('is one recipient when two of its references are named, and does not hear of what it wrote itself', async () => {
    const { faces, as, system, subscribing, inboxOf } = world()
    await faces.sending.send(system, request('e1', { named: [agent('a'), agent('c')] }))
    expect(eventsOf(await inboxOf('c'))).toEqual(['e1'])
    await faces.subscriptions.set(as('a'), subscribing('a'))
    const own = { origin: { emitter: agent('c'), depth: 0 } }
    await faces.sending.send(system, request('e2', own))
    expect(eventsOf(await inboxOf('a'))).toEqual(['e1'])
  })

  it('is asked about once in a call, whatever names it', async () => {
    const { state, faces, as, subscribing } = world()
    await faces.subscriptions.set(as('b'), subscribing('b'))
    expect(state.reads).toBe(1)
  })
})

describe('an event about an agent', () => {
  const about = (ref: string) => ({ scope: { kind: 'subject', equals: ref } as const })
  const mine = (ref: string, name = 'ended') => ({
    recipient: person,
    source,
    type: name,
    ...about(ref),
    level: 'weak' as const,
    note: null,
    term: { kind: 'standing' as const },
  })

  it.each([
    ['the origin', 'a', 'c'],
    ['the one that went on', 'c', 'a'],
  ])(
    'reaches the person who subscribed on %s, and is shown as the one that goes on now',
    async (_name, on, ended) => {
      const { state, faces, owner, system } = world()
      expect(await faces.subscriptions.set(owner, mine(on))).toMatchObject({
        value: about('c'),
      })
      const content = { title: 'Ended', body: '', locator: { kind: 'work', ref: 'a' } }
      await faces.sending.send(system, request('e1', { type: 'ended', subject: ended, content }))
      state.current = 'b'
      const page = await faces.inbox.list(owner, {
        recipient: person,
        filter: 'all',
        after: null,
        limit: 5,
      })
      expect(page).toMatchObject({ value: { entries: [{ subject: 'b', cause: about('b') }] } })
      const ref = { recipient: person, identity: request('e1').identity }
      expect(await faces.inbox.read(owner, ref)).toMatchObject({
        value: { subject: 'b', locator: { kind: 'work', ref: 'b' } },
      })
      expect(await faces.subscriptions.listTenant(owner)).toMatchObject({ value: [about('b')] })
      const { level: _l, note: _n, term: _t, ...key } = mine('b')
      expect(await faces.subscriptions.remove(owner, key)).toMatchObject({ recalled: false })
      expect(await faces.subscriptions.list(owner, person)).toMatchObject({ value: [] })
    },
  )

  it('also counts for the agents it is about besides', async () => {
    const { faces, owner, system } = world()
    await faces.subscriptions.set(owner, mine('b'))
    const sent = request('e1', { type: 'ended', subject: 'z', alsoAbout: ['c'] })
    expect(await faces.sending.send(system, sent)).toMatchObject({
      value: { recipients: [person] },
    })
  })

  it('leaves the subject of any other type as it is, though it reads like an agent', async () => {
    const { faces, owner, system } = world()
    await faces.subscriptions.set(owner, mine('b', 'built'))
    expect(await faces.sending.send(system, request('e1', { subject: 'a' }))).toMatchObject({
      value: { recipients: [] },
    })
    expect(await faces.subscriptions.list(owner, person)).toMatchObject({ value: [about('b')] })
  })
})

describe('what cannot be read or does not hold', () => {
  it.each(['x', 'throws'])('answers no basis for the agent %s, and writes nothing', async ref => {
    const { faces, own, as, owner, system, subscribing } = world()
    expect(await faces.subscriptions.set(owner, subscribing(ref))).toEqual(unavailable)
    expect(await faces.subscriptions.set(as(ref), subscribing('a'))).toEqual(unavailable)
    expect(await faces.sending.send(system, request('e1', { named: [agent(ref)] }))).toEqual(
      unavailable,
    )
    expect(await own.sending.querySend(system, request('e1').identity)).toMatchObject({
      value: { kind: 'not-submitted' },
    })
    expect(await own.subscriptions.listTenant(owner)).toMatchObject({ value: [] })
  })

  it('shows an agent by the reference it is kept under while the one that goes on cannot be read', async () => {
    const { state, faces, as, subscribing } = world()
    await faces.subscriptions.set(as('b'), subscribing('b'))
    state.current = 'throws'
    expect(await faces.subscriptions.list(as('b'), agent('b'))).toMatchObject({
      value: [{ recipient: agent('a') }],
    })
  })

  it('leaves an agent nobody knows to the authority, and a request that does not parse to its refusal', async () => {
    const { faces, authority, owner, system, subscribing } = world()
    authority.answer((_ctx, action) =>
      action.kind === 'subscribe-for' && action.recipient.kind === 'agent' ? 'denied' : 'allowed',
    )
    expect(await faces.subscriptions.set(owner, subscribing('z'))).toEqual({
      kind: 'refused',
      reason: 'not-permitted',
    })
    expect(await faces.sending.send(system, {} as never)).toMatchObject({ kind: 'refused' })
    expect(await faces.subscriptions.set(owner, {} as never)).toMatchObject({ kind: 'refused' })
    expect(await faces.subscriptions.remove(owner, {} as never)).toMatchObject({ kind: 'refused' })
    expect(await faces.sending.prune(system, {} as never)).toMatchObject({ kind: 'refused' })
  })

  it('prunes the subscriptions of the agent whichever of its references the source gives', async () => {
    const { faces, as, system, subscribing } = world()
    const scope = { kind: 'subject', equals: 'repo/a' } as const
    await faces.subscriptions.set(as('b'), subscribing('b', { scope }))
    const prune = { source, recipient: agent('c'), scopes: ['repo/a'] }
    expect(await faces.sending.prune(system, prune)).toMatchObject({ recalled: false })
    expect(await faces.subscriptions.list(as('b'), agent('b'))).toMatchObject({ value: [] })
  })
})

it('shows where a standing item leads now', async () => {
  const { faces, owner, standing } = world()
  const item = {
    id: 'i1',
    source,
    type: 'open',
    subject: 'repo/a',
    title: 'Open',
    locator: { kind: 'work', ref: 'a' },
    since: '2026-11-18T05:00:00.000Z',
  }
  standing.set({ kind: 'ok', items: [item] } as never)
  expect(await faces.inbox.standing(owner, person)).toMatchObject({
    value: [{ ...item, locator: { kind: 'work', ref: 'c' } }],
  })
})
