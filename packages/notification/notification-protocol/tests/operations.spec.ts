import { revisionOf } from '@omne-harness/public-contract'
import { describe, expect, it } from 'vitest'
import { notificationProtocol } from '@omne-harness/notification-protocol'
import { writeJsonText } from '@omne-harness/json-text'
import { expectRoundTrip, limits, readSample, tenant, tree } from './fixtures/samples.ts'

const { operations, observations } = notificationProtocol
const person = { kind: 'person' }
const agent = { kind: 'agent', ref: 'session-7' }
const instant = '2026-11-18T06:00:00Z'
const marks = { seenAt: null, resolved: null, supersededBy: null }
const resolved = {
  seenAt: instant,
  resolved: { how: 'done', at: instant },
  supersededBy: { source: 'demo.builds', event: 'b2' },
}
const summary = {
  source: 'demo.builds',
  event: 'b1',
  recipient: person,
  sequence: 3,
  type: 'failed',
  title: 'Build b1 failed',
  level: 'strong',
  cause: { kind: 'subscription', scope: { kind: 'subject-prefix', prefix: 'repo/' }, note: null },
  acceptedAt: instant,
  marks,
}
const subscription = {
  recipient: agent,
  source: 'demo.builds',
  type: 'failed',
  scope: { kind: 'subject', equals: 'repo/a' },
  level: 'strong',
  note: 'open a card',
  term: { kind: 'until', at: instant },
  creator: { kind: 'agent', session: 'session-1' },
  expired: false,
}
const destination = {
  recipient: person,
  id: 'default',
  channel: 'in-app',
  address: '',
  minLevel: 'weak',
  builtin: true,
  blockedSince: null,
  state: 'enabled',
}
const READS = [
  'list-inbox',
  'list-standing',
  'read-notification',
  'query-send',
  'list-subscriptions',
  'list-tenant-subscriptions',
  'read-beat',
  'read-strategy',
  'list-destinations',
  'list-sources',
  'list-channels',
]
const COMMITS = [
  'send',
  'mark',
  'snooze-notification',
  'set-subscription',
  'remove-subscription',
  'set-beat',
  'set-strategy',
  'set-focus',
  'set-wake-ceiling',
  'add-destination',
  'change-destination',
  'remove-destination',
]

describe('notification/v2', () => {
  it('is notification major 2 with eleven reads, twelve commits and one observation', () => {
    expect([notificationProtocol.name, notificationProtocol.major]).toEqual(['notification', 2])
    expect(Object.keys(operations).sort()).toEqual([...READS, ...COMMITS].sort())
    expect(Object.keys(observations)).toEqual(['observe-changes'])
    for (const [name, operation] of Object.entries(operations)) {
      expect([name, operation.effect]).toEqual([name, READS.includes(name) ? 'read' : 'commit'])
      expect([name, operation.identity, operation.limit, operation.countsAsAccess]).toEqual([
        name,
        'login',
        name === 'send' ? 'input' : 'small',
        true,
      ])
    }
  })

  it('gives every commit an answer for nothing changed and for an unknown result, and no read either', () => {
    for (const [name, operation] of Object.entries(operations)) {
      const outcomes = Object.keys(operation.outcomes)
      expect([name, outcomes.includes('unknown')]).toEqual([name, COMMITS.includes(name)])
      expect([name, outcomes.includes('no-change')]).toEqual([name, COMMITS.includes(name)])
      for (const fixed of ['denied', 'basis-unavailable', 'protocol-rejected'])
        expect([name, fixed, outcomes.includes(fixed)]).toEqual([name, fixed, true])
    }
  })
})

describe('the inbox', () => {
  it('lists a page of summaries with a cursor', () => {
    const body = { tenant, recipient: person, filter: 'unresolved', after: null, limit: 20 }
    expectRoundTrip(operations['list-inbox'].body, body)
    expectRoundTrip(operations['list-inbox'].body, {
      ...body,
      recipient: agent,
      filter: 'all',
      after: 7,
    })
    expectRoundTrip(operations['list-inbox'].outcomes.succeeded, { entries: [summary], next: 3 })
    expectRoundTrip(operations['list-inbox'].outcomes.succeeded, { entries: [], next: null })
    expectRoundTrip(operations['list-inbox'].outcomes['not-found'], {})
    for (const bad of [
      { ...body, limit: 0 },
      { ...body, limit: 101 },
      { ...body, after: -1 },
      { ...body, filter: 'open' },
      { ...body, recipient: { kind: 'team' } },
      { ...body, recipient: { kind: 'agent', ref: '' } },
      { ...body, extra: true },
    ])
      expect(readSample(operations['list-inbox'].body, bad).ok).toBe(false)
  })

  it('lists the open standing items of one recipient, each with its level', () => {
    const standing = operations['list-standing']
    expect(standing.since).toBe(2)
    expectRoundTrip(standing.body, { tenant, recipient: person })
    const item = {
      id: 'i1',
      source: 'demo.calendar',
      type: 'feed-broken',
      subject: 'cal/a',
      title: 'Calendar feed is broken',
      locator: { kind: 'calendar', ref: 'a' },
      since: instant,
      level: 'strong',
    }
    expectRoundTrip(standing.outcomes.succeeded, { items: [item] })
    expectRoundTrip(standing.outcomes.succeeded, {
      items: [{ ...item, subject: null, locator: null, level: 'weak' }],
    })
    expectRoundTrip(standing.outcomes.succeeded, { items: [] })
    expect(Object.keys(standing.outcomes).sort()).toEqual(
      ['basis-unavailable', 'denied', 'invalid', 'protocol-rejected', 'succeeded'].sort(),
    )
    for (const bad of [
      { ...item, level: 'off' },
      { ...item, since: 'yesterday' },
    ])
      expect(readSample(standing.outcomes.succeeded, { items: [bad] }).ok).toBe(false)
    expect(readSample(standing.body, { tenant, recipient: { kind: 'team' } }).ok).toBe(false)
  })

  it('reads one notification in full, with every kind of cause and every mark', () => {
    expectRoundTrip(operations['read-notification'].body, {
      tenant,
      recipient: person,
      source: 'demo.builds',
      event: 'b1',
    })
    const view = {
      ...summary,
      subject: 'repo/a',
      at: instant,
      body: '',
      locator: { kind: 'build', ref: 'b1' },
    }
    expectRoundTrip(operations['read-notification'].outcomes.succeeded, view)
    for (const cause of [{ kind: 'named' }, { kind: 'type-default' }])
      expectRoundTrip(operations['read-notification'].outcomes.succeeded, {
        ...view,
        cause,
        marks: resolved,
        subject: null,
        locator: null,
        level: 'weak',
      })
    expect(
      readSample(operations['read-notification'].outcomes.succeeded, { ...view, level: 'off' }).ok,
    ).toBe(false)
    expect(
      readSample(operations['read-notification'].outcomes.succeeded, { ...view, title: '' }).ok,
    ).toBe(false)
  })

  it('marks with one of four operations and says why a mark conflicts', () => {
    const body = {
      tenant,
      recipient: person,
      source: 'demo.builds',
      event: 'b1',
      operation: 'done',
    }
    for (const operation of ['seen', 'done', 'dismiss', 'restore'])
      expectRoundTrip(operations.mark.body, { ...body, operation })
    expect(readSample(operations.mark.body, { ...body, operation: 'archive' }).ok).toBe(false)
    expectRoundTrip(operations.mark.outcomes.succeeded, resolved)
    expectRoundTrip(operations.mark.outcomes['no-change'], marks)
    for (const reason of ['restore-first', 'superseded'])
      expectRoundTrip(operations.mark.outcomes.conflict, { reason })
    expect(readSample(operations.mark.outcomes.conflict, { reason: 'other' }).ok).toBe(false)
  })

  it('snoozes until a time or takes it back, and says marks carry the time from revision 2', () => {
    const snooze = operations['snooze-notification']
    expect(snooze.since).toBe(2)
    const body = { tenant, recipient: person, source: 'demo.builds', event: 'b1' }
    for (const until of [instant, null]) expectRoundTrip(snooze.body, { ...body, until })
    expect(readSample(snooze.body, body).ok).toBe(false)
    expect(readSample(snooze.body, { ...body, until: 'soon' }).ok).toBe(false)
    const snoozed = { ...marks, snoozedUntil: instant }
    expectRoundTrip(snooze.outcomes.succeeded, snoozed)
    expectRoundTrip(snooze.outcomes['no-change'], { ...marks, snoozedUntil: null })
    expectRoundTrip(snooze.outcomes.invalid, { reason: 'request' })
    for (const reason of ['restore-first', 'superseded'])
      expectRoundTrip(snooze.outcomes.conflict, { reason })
    expectRoundTrip(operations['list-inbox'].outcomes.succeeded, {
      entries: [{ ...summary, marks: snoozed }],
      next: null,
    })
  })

  it('says whether an entry came from outside, from revision 3, and reads one without it', () => {
    const outside = { ...summary, external: true }
    for (const entry of [outside, { ...summary, external: false }, summary])
      expectRoundTrip(operations['list-inbox'].outcomes.succeeded, { entries: [entry], next: null })
    const view = { ...outside, subject: null, at: instant, body: 'b', locator: null }
    expectRoundTrip(operations['read-notification'].outcomes.succeeded, view)
    expect(
      readSample(operations['read-notification'].outcomes.succeeded, {
        ...view,
        external: 'yes',
      }).ok,
    ).toBe(false)
  })

  it('carries a filter on subscriptions and causes and the attributes of a type, from revision 4', () => {
    const filter = [
      { attribute: 'service', equals: 'billing' },
      { attribute: 'state', in: ['open', 'stale'] },
    ]
    const { creator: _creator, expired: _expired, ...change } = { ...subscription, filter }
    expectRoundTrip(operations['set-subscription'].body, { tenant, ...change })
    expectRoundTrip(operations['set-subscription'].outcomes.succeeded, { ...subscription, filter })
    const { level: _level, note: _note, term: _term, ...key } = change
    expectRoundTrip(operations['remove-subscription'].body, { tenant, ...key })
    const cause = { ...summary.cause, filter }
    expectRoundTrip(operations['list-inbox'].outcomes.succeeded, {
      entries: [{ ...summary, cause }],
      next: null,
    })
    for (const bad of [
      [{ attribute: 'service' }],
      [{ attribute: 'service', equals: 'a', in: ['b'] }],
      [{ attribute: 'service', in: 'billing' }],
      { service: { equals: 'billing' } },
    ])
      expect(
        readSample(operations['set-subscription'].body, { tenant, ...change, filter: bad }).ok,
      ).toBe(false)
    const refused = operations['set-subscription'].outcomes.invalid
    expectRoundTrip(refused, { reason: 'request', why: 'filter-does-not-fit' })
    expect(readSample(refused, { reason: 'request', why: 'other' }).ok).toBe(false)
  })

  it('says a subscription is refused because its scope is closed from revision 5, and before that only that it is refused', () => {
    const refused = operations['set-subscription'].outcomes.invalid
    const closed = { reason: 'request', detail: 'scope-closed' }
    expectRoundTrip(refused, closed)
    expect(readSample(refused, { reason: 'request', detail: 'other' }).ok).toBe(false)
    const read = readSample(refused, closed)
    if (!read.ok) throw new Error('the closed refusal does not read')
    const older = refused.write(read.value, limits, 4)
    expect(older.ok && JSON.parse(writeJsonText(older.value))).toEqual({ reason: 'request' })
    expect(refused.read(tree(closed), limits, 4).ok).toBe(false)
  })

  it('says what an entry is about and its replace key from revision 6, and before that leaves them out', () => {
    const told = { ...summary, subject: 'ses_1', replaceKey: 'weekly' }
    const listed = operations['list-inbox'].outcomes.succeeded
    for (const entry of [told, { ...summary, subject: null, replaceKey: null }, summary])
      expectRoundTrip(listed, { entries: [entry], next: null })
    expect(readSample(listed, { entries: [{ ...told, replaceKey: 7 }], next: null }).ok).toBe(false)
    const read = readSample(listed, { entries: [told], next: null })
    if (!read.ok) throw new Error('the entry does not read')
    const older = listed.write(read.value, limits, 5)
    expect(older.ok && JSON.parse(writeJsonText(older.value))).toEqual({
      entries: [summary],
      next: null,
    })
  })

  it("lists every recipient's subscriptions of the tenant from revision 7, an agent's creator with its call", () => {
    const listed = operations['list-tenant-subscriptions']
    expect(listed.since).toBe(7)
    expectRoundTrip(listed.body, { tenant })
    expect(readSample(listed.body, { tenant, recipient: person }).ok).toBe(false)
    const byAgent = {
      ...subscription,
      creator: { kind: 'agent', session: 'session-1', call: 'call-1' },
    }
    const byOwner = { ...subscription, recipient: person, creator: { kind: 'human' } }
    expectRoundTrip(listed.outcomes.succeeded, { subscriptions: [byAgent, byOwner] })
    expectRoundTrip(listed.outcomes.succeeded, { subscriptions: [subscription] })
    const read = readSample(listed.outcomes.succeeded, { subscriptions: [byAgent] })
    if (!read.ok) throw new Error('the subscription does not read')
    const older = operations['list-subscriptions'].outcomes.succeeded.write(read.value, limits, 6)
    expect(older.ok && JSON.parse(writeJsonText(older.value))).toEqual({
      subscriptions: [subscription],
    })
    expect(revisionOf(notificationProtocol)).toBe(7)
  })

  it('answers what became of a send', () => {
    expectRoundTrip(operations['query-send'].body, { tenant, source: 'demo.builds', event: 'b1' })
    expectRoundTrip(operations['query-send'].outcomes.succeeded, { kind: 'not-submitted' })
    expectRoundTrip(operations['query-send'].outcomes.succeeded, {
      kind: 'accepted',
      notifications: [
        { recipient: person, marks },
        { recipient: agent, marks: resolved },
      ],
    })
  })
})

describe('a send by the owner', () => {
  const send = {
    tenant,
    source: 'owner.posts',
    event: 'p1',
    type: 'post',
    subject: null,
    title: 'Water the plants',
    body: 'Before Friday.',
    locator: null,
    replaceKey: null,
    renotify: false,
    named: [person],
  }

  it('hands one event over under a source, with or without subject, locator and replace key', () => {
    expectRoundTrip(operations.send.body, send)
    expectRoundTrip(operations.send.body, {
      ...send,
      subject: 'garden',
      locator: { kind: 'session', ref: 's-1' },
      replaceKey: 'plants',
      renotify: true,
      named: [person, agent],
    })
    expectRoundTrip(operations.send.body, { ...send, body: '', named: [] })
  })

  it.each([
    ['no title', { title: '' }],
    ['no event id', { event: '' }],
    ['no source', { source: '' }],
    ['a locator without a reference', { locator: { kind: 'session' } }],
    ['a recipient of an unknown kind', { named: [{ kind: 'group' }] }],
    ['seventeen named recipients', { named: Array.from({ length: 17 }, () => person) }],
    ['a time of its own', { at: instant }],
    ['an origin of its own', { origin: { emitter: agent, depth: 0 } }],
  ])('does not take %s', (_name, more) => {
    expect(readSample(operations.send.body, { ...send, ...more }).ok).toBe(false)
  })

  it('answers who received it, the same for a send that is recalled', () => {
    for (const outcome of ['succeeded', 'no-change'] as const) {
      expectRoundTrip(operations.send.outcomes[outcome], { recipients: [person, agent] })
      expectRoundTrip(operations.send.outcomes[outcome], { recipients: [] })
    }
  })

  it('says that the same identity already carries other content', () => {
    expectRoundTrip(operations.send.outcomes.conflict, { reason: 'different-content' })
    expect(readSample(operations.send.outcomes.conflict, { reason: 'superseded' }).ok).toBe(false)
  })
})

describe('subscriptions and the beat', () => {
  it('sets, lists and removes a subscription over every scope, level, term and creator', () => {
    const { creator: _creator, expired: _expired, ...change } = subscription
    expectRoundTrip(operations['set-subscription'].body, { tenant, ...change })
    for (const scope of [{ kind: 'all' }, { kind: 'subject-prefix', prefix: 'repo/' }])
      for (const term of [{ kind: 'standing' }, { kind: 'once' }])
        for (const level of ['off', 'weak', 'strong'])
          expectRoundTrip(operations['set-subscription'].body, {
            tenant,
            ...change,
            scope,
            term,
            level,
            note: null,
          })
    for (const creator of [
      { kind: 'human' },
      { kind: 'agent', session: 's-1' },
      { kind: 'system' },
    ])
      expectRoundTrip(operations['set-subscription'].outcomes.succeeded, {
        ...subscription,
        creator,
        expired: true,
      })
    for (const creator of [
      { kind: 'agent' },
      { kind: 'human', session: 's-1' },
      { kind: 'owner' },
      { kind: 'blanket', scope: 'standing' },
    ])
      expect(
        readSample(operations['set-subscription'].outcomes.succeeded, {
          ...subscription,
          creator,
        }).ok,
      ).toBe(false)
    expect(
      readSample(operations['set-subscription'].outcomes.succeeded, {
        ...subscription,
        basis: { kind: 'owner' },
      }).ok,
    ).toBe(false)
    expectRoundTrip(operations['set-subscription'].outcomes['no-change'], subscription)
    expectRoundTrip(operations['list-subscriptions'].outcomes.succeeded, {
      subscriptions: [subscription],
    })
    const { level: _level, note: _note, term: _term, ...key } = change
    expectRoundTrip(operations['remove-subscription'].body, { tenant, ...key })
    expect(readSample(operations['remove-subscription'].body, { tenant, ...change }).ok).toBe(false)
    expectRoundTrip(operations['remove-subscription'].outcomes.succeeded, {})
    expectRoundTrip(operations['remove-subscription'].outcomes['no-change'], {})
    for (const bad of [
      { ...change, scope: { kind: 'subject-suffix', suffix: 'x' } },
      { ...change, term: { kind: 'until' } },
      { ...change, level: 'loud' },
      { ...change, note: '' },
    ])
      expect(readSample(operations['set-subscription'].body, { tenant, ...bad }).ok).toBe(false)
  })

  it('reads and sets a beat', () => {
    const beats = [{ kind: 'default' }, { kind: 'off' }, { kind: 'every', minutes: 30 }]
    for (const beat of beats) {
      expectRoundTrip(operations['set-beat'].body, { tenant, recipient: person, beat })
      expectRoundTrip(operations['set-beat'].outcomes.succeeded, beat)
      expectRoundTrip(operations['set-beat'].outcomes['no-change'], beat)
      expectRoundTrip(operations['read-beat'].outcomes.succeeded, beat)
    }
    const zero = { tenant, recipient: person, beat: { kind: 'every', minutes: 0 } }
    expect(readSample(operations['set-beat'].body, zero).ok).toBe(false)
  })

  it('reads and sets a strategy, its params any JSON, and says why a kind refused them', () => {
    const params = { batches: [{ name: 'weekly', boundMs: 1.5e9 }], quiet: [], on: true, x: null }
    const chosen = { kind: 'notification.tiered', params }
    const effective = { ...chosen, revision: 2, since: instant }
    const focus = false
    const ceiling = null
    expect(operations['read-strategy'].since).toBe(2)
    expect(operations['set-strategy'].since).toBe(2)
    expectRoundTrip(operations['read-strategy'].body, { tenant, recipient: agent })
    for (const reading of [
      { chosen, effective, focus, ceiling, failure: null },
      {
        chosen: null,
        effective: { ...effective, params: [1, 'a'], revision: 0 },
        focus: true,
        ceiling: { windowMs: 3_600_000, max: 2 },
        failure: { kind: 'demo.kind', reason: 'timed-out', at: instant },
      },
    ]) {
      expectRoundTrip(operations['read-strategy'].outcomes.succeeded, reading)
      expectRoundTrip(operations['set-strategy'].outcomes.succeeded, reading)
      expectRoundTrip(operations['set-strategy'].outcomes['no-change'], reading)
      expectRoundTrip(operations['set-focus'].outcomes.succeeded, reading)
      expectRoundTrip(operations['set-focus'].outcomes['no-change'], reading)
      expectRoundTrip(operations['set-wake-ceiling'].outcomes.succeeded, reading)
      expectRoundTrip(operations['set-wake-ceiling'].outcomes['no-change'], reading)
    }
    expect(operations['set-wake-ceiling'].since).toBe(2)
    for (const value of [null, { windowMs: 3_600_000, max: 2 }])
      expectRoundTrip(operations['set-wake-ceiling'].body, {
        tenant,
        recipient: agent,
        ceiling: value,
      })
    const noMax = { tenant, recipient: agent, ceiling: { windowMs: 60_000 } }
    expect(readSample(operations['set-wake-ceiling'].body, noMax).ok).toBe(false)
    expectRoundTrip(operations['set-wake-ceiling'].outcomes.invalid, { reason: 'request', why: '' })
    const shorter = { reason: 'bound-shorter', why: 'daily' }
    expectRoundTrip(operations['set-wake-ceiling'].outcomes.invalid, shorter)
    expect(operations['set-focus'].since).toBe(2)
    for (const on of [true, false])
      expectRoundTrip(operations['set-focus'].body, { tenant, recipient: person, on })
    const noOn = { tenant, recipient: person, on: 'yes' }
    expect(readSample(operations['set-focus'].body, noOn).ok).toBe(false)
    const withoutFocus = { chosen, effective, ceiling }
    expect(readSample(operations['read-strategy'].outcomes.succeeded, withoutFocus).ok).toBe(false)
    for (const value of [chosen, null, { kind: 'k', params: 'text' }])
      expectRoundTrip(operations['set-strategy'].body, { tenant, recipient: person, chosen: value })
    expect(
      readSample(operations['set-strategy'].body, { tenant, recipient: person, chosen: {} }).ok,
    ).toBe(false)
    for (const reason of ['request', 'unknown-kind'])
      expectRoundTrip(operations['set-strategy'].outcomes.invalid, { reason, why: '' })
    const refused = { reason: 'not-usable', why: 'a batch bound is below the wake window' }
    expectRoundTrip(operations['set-strategy'].outcomes.invalid, refused)
    const other = { reason: 'out-of-range', why: '' }
    expect(readSample(operations['set-strategy'].outcomes.invalid, other).ok).toBe(false)
  })
})

describe('destinations and the catalogue', () => {
  it('lists, adds, changes and removes a destination', () => {
    expectRoundTrip(operations['list-destinations'].outcomes.succeeded, {
      destinations: [
        destination,
        { ...destination, blockedSince: instant, state: 'channel-absent' },
        { ...destination, state: 'disabled' },
      ],
    })
    const add = { tenant, recipient: person, channel: 'mail', address: 'me@x', minLevel: 'strong' }
    expectRoundTrip(operations['add-destination'].body, add)
    expect(readSample(operations['add-destination'].body, { ...add, minLevel: 'off' }).ok).toBe(
      false,
    )
    const ref = { tenant, recipient: person, id: 'default' }
    for (const patch of [
      { enabled: false },
      { minLevel: 'strong' },
      { enabled: true, minLevel: 'weak' },
      {},
    ])
      expectRoundTrip(operations['change-destination'].body, { ...ref, ...patch })
    expectRoundTrip(operations['change-destination'].outcomes['not-found'], {})
    expectRoundTrip(operations['remove-destination'].body, ref)
    expectRoundTrip(operations['remove-destination'].outcomes['not-writable'], {})
  })

  it('lists sources with their event types, and channels', () => {
    const type = {
      name: 'failed',
      label: 'Build failed',
      description: '',
      kind: 'event',
      subject: { presence: 'optional', hint: '' },
      subscribable: ['person', 'agent'],
      nameable: [],
      defaults: { person: 'strong', agent: 'off' },
      external: false,
    }
    expectRoundTrip(operations['list-sources'].body, { tenant })
    expectRoundTrip(operations['list-sources'].outcomes.succeeded, {
      sources: [
        { name: 'demo.builds', label: 'Builds', types: [type, { ...type, kind: 'standing' }] },
      ],
    })
    const typed = operations['list-sources'].outcomes.succeeded
    const withType = (more: object) => ({
      sources: [{ name: 's.s', label: 'S', types: [{ ...type, ...more }] }],
    })
    for (const presence of ['none', 'optional', 'required'])
      expectRoundTrip(typed, withType({ subject: { presence, hint: 'h' } }))
    expectRoundTrip(
      typed,
      withType({ attributes: [{ name: 'service', label: 'Service', atSource: true }] }),
    )
    for (const more of [
      { attributes: [{ name: 'service', label: 'Service' }] },
      { subject: { presence: 'sometimes', hint: '' } },
      { kind: 'other' },
      { defaults: { person: 'loud', agent: 'off' } },
      { subscribable: ['team'] },
    ])
      expect(readSample(typed, withType(more)).ok).toBe(false)
    expectRoundTrip(operations['list-channels'].outcomes.succeeded, {
      channels: [{ name: 'in-app', label: '应用内', leavesSystem: false, addressHint: '' }],
    })
  })
})

describe('the observation', () => {
  it('opens for a tenant and says only what may have changed', () => {
    const observe = observations['observe-changes']
    expect([observe.identity, observe.ends]).toEqual(['login', []])
    expectRoundTrip(observe.open, { tenant })
    for (const about of ['inbox', 'catalog'])
      expectRoundTrip(observe.frame, { kind: 'changed', about })
    expect(readSample(observe.frame, { kind: 'changed', about: 'inbox', entries: [] }).ok).toBe(
      false,
    )
    expect(readSample(observe.frame, { kind: 'changed', about: 'everything' }).ok).toBe(false)
  })
})

describe('the invalid outcome', () => {
  const INVALID: Record<string, readonly string[]> = {
    'list-inbox': [],
    'list-standing': [],
    'read-notification': [],
    mark: [],
    'snooze-notification': [],
    'query-send': [],
    send: [
      'too-large',
      'unknown-event-type',
      'standing-type',
      'invalid-subject',
      'naming-not-allowed',
      'recipient-not-admissible',
    ],
    'list-subscriptions': [],
    'set-subscription': ['term-in-past', 'not-subscribable', 'scope-does-not-fit'],
    'remove-subscription': [],
    'read-beat': [],
    'set-beat': ['out-of-range'],
    'read-strategy': [],
    'set-focus': [],
    'list-destinations': [],
    'add-destination': ['address'],
    'change-destination': [],
    'remove-destination': [],
  }

  it('names the value rules of the domain and, where there are any, what else it refuses', () => {
    const all = operations as Record<string, { outcomes: Record<string, unknown> }>
    const declared = Object.keys(all).filter(name => 'invalid' in all[name]!.outcomes)
    const withWhy = ['set-strategy', 'set-wake-ceiling']
    expect(declared.sort()).toEqual([...Object.keys(INVALID), ...withWhy].sort())
    for (const [name, more] of Object.entries(INVALID)) {
      const codec = all[name]!.outcomes.invalid as never
      for (const reason of ['request', ...more]) expectRoundTrip(codec, { reason })
      const foreign = ['out-of-range', 'address', 'term-in-past'].filter(r => !more.includes(r))
      for (const reason of ['', ...foreign]) expect(readSample(codec, { reason }).ok).toBe(false)
    }
  })
})

describe('the closed sets of the protocol', () => {
  it('takes both ways a notification is resolved and nothing else', () => {
    const codec = operations.mark.outcomes.succeeded
    for (const how of ['done', 'dismissed'])
      expectRoundTrip(codec, { ...marks, resolved: { how, at: instant } })
    expect(readSample(codec, { ...marks, resolved: { how: 'gone', at: instant } }).ok).toBe(false)
  })

  it('takes the three states of a destination and nothing else', () => {
    const codec = operations['add-destination'].outcomes.succeeded
    for (const state of ['enabled', 'disabled', 'channel-absent'])
      expectRoundTrip(codec, { ...destination, state })
    expect(readSample(codec, { ...destination, state: 'gone' }).ok).toBe(false)
    expect(readSample(codec, { ...destination, minLevel: 'off' }).ok).toBe(false)
  })
})
