import {
  lastKnownOf,
  settledOnWake,
  subscriptionsOf,
  watchedBySubject,
  watchingOf,
  type Availability,
  type ChangesAnswer,
} from '@omne-harness/drb-contract'
import { describe, expect, it } from 'vitest'

const AT = '2026-12-02T10:00:00.000Z'
const observable = (rest: object): ChangesAnswer =>
  ({ state: 'observable', source: 'mcp.mail-abc', filter: {}, ...rest }) as ChangesAnswer

describe('the subscriptions an observable answer gives', () => {
  it.each([
    [{ type: 'changed', scope: { kind: 'subject', equals: 'p1' } }],
    [{ type: 'reply.received', scope: { kind: 'all' }, filter: { thread: { equals: 't-42' } } }],
    [{ type: 'result.inbox', scope: { kind: 'subject-prefix', prefix: 'job/' } }],
    [{ type: 'failed', filter: { repo: { in: ['alpha', 'b'] } } }],
    [{ type: 'started' }],
    [{ type: 'a', filter: { thread: { equals: 'a long thread id' } } }],
  ])('reads %j as written', entry => {
    expect(subscriptionsOf(observable({ subscriptions: [entry] }))).toEqual([entry])
  })

  it.each([
    ['none given, as a kind of revision 2 answers', {}],
    ['an empty list', { subscriptions: [] }],
    ['a type that is no event type name', { subscriptions: [{ type: 'Reply Received' }] }],
    ['a scope of no known kind', { subscriptions: [{ type: 'a', scope: { kind: 'near' } }] }],
    [
      'a condition that is neither',
      { subscriptions: [{ type: 'a', filter: { t: { not: 'x' } } }] },
    ],
    ['a field it does not have', { subscriptions: [{ type: 'a', level: 'strong' }] }],
    ['one bad entry among good ones', { subscriptions: [{ type: 'a' }, { type: '' }] }],
    ['a source that is no source name', { source: 'mail', subscriptions: [{ type: 'a' }] }],
    [
      'a source with more before its name',
      { source: 'x mcp.mail', subscriptions: [{ type: 'a' }] },
    ],
    ['a source with more after its name', { source: 'mcp.mail!', subscriptions: [{ type: 'a' }] }],
    ['a type with more after its name', { subscriptions: [{ type: 'reply.received now' }] }],
    [
      'a condition on an empty value',
      { subscriptions: [{ type: 'a', filter: { t: { equals: '' } } }] },
    ],
  ])('reads nothing from %s', (_, rest) => {
    expect(subscriptionsOf(observable(rest))).toBeNull()
  })

  it('reads nothing from an answer that is not observable', () => {
    expect(subscriptionsOf({ state: 'query-only', how: 'read it again' })).toBeNull()
    expect(subscriptionsOf({ state: 'unsupported', reason: 'no events' })).toBeNull()
    expect(watchingOf({ state: 'query-only', how: 'read it again' })).toBeNull()
    const carried = { subscriptions: [{ type: 'a' }], standing: { state: 'watching' } }
    const dressed = { state: 'query-only', how: 'read it again', source: 'a.b', ...carried }
    expect(subscriptionsOf(dressed as never)).toBeNull()
    expect(watchingOf(dressed as never)).toBeNull()
  })
})

describe('whether a member is watched now', () => {
  it.each([
    [{ state: 'watching' }],
    [{ state: 'interrupted', since: AT, reason: 'the connection is down' }],
  ])('reads %j as written', standing => {
    expect(watchingOf(observable({ standing }))).toEqual(standing)
  })

  it.each([
    ['nothing said', {}],
    ['a state it does not have', { standing: { state: 'paused' } }],
    ['an interruption with no instant', { standing: { state: 'interrupted', reason: 'x' } }],
    ['an instant that is none', { standing: { state: 'interrupted', since: 'today', reason: '' } }],
  ])('reads nothing from %s', (_, rest) => {
    expect(watchingOf(observable(rest))).toBeNull()
  })
})

describe('what a member last was', () => {
  const unread = (rest: object): Availability =>
    ({ state: 'basis-unavailable', reason: 'the connection is down', ...rest }) as Availability

  it.each(['ready', 'missing', 'unavailable'] as const)('reads %s with its instant', state => {
    expect(lastKnownOf(unread({ lastKnown: { state, at: AT } }))).toEqual({ state, at: AT })
  })

  it.each([
    ['none carried', unread({})],
    [
      'a state that is no settled one',
      unread({ lastKnown: { state: 'basis-unavailable', at: AT } }),
    ],
    ['no instant', unread({ lastKnown: { state: 'ready' } })],
    ['an answer that tells now', { state: 'ready', lastKnown: { state: 'ready', at: AT } }],
  ])('reads nothing from %s', (_, answer) => {
    expect(lastKnownOf(answer as Availability)).toBeNull()
  })
})

describe('the shared answers of a kind', () => {
  it('writes one subscription for each event type about the object, and the answer of revision 2 without types', () => {
    const scope = { kind: 'subject', equals: 's1' }
    const legacy = { state: 'observable', source: 'schedule.jobs', filter: { scope } }
    expect(watchedBySubject('schedule.jobs', undefined, 's1')).toEqual(legacy)
    expect(watchedBySubject('schedule.jobs', [], 's1')).toEqual(legacy)
    const answer = watchedBySubject('schedule.jobs', ['started', 'result.inbox'], 's1')
    expect(answer).toEqual({
      ...legacy,
      subscriptions: [
        { type: 'started', scope },
        { type: 'result.inbox', scope },
      ],
      standing: { state: 'watching' },
    })
    expect(subscriptionsOf(answer)).toHaveLength(2)
  })

  it.each([
    [{ state: 'ready' }, { state: 'done', verified: true }],
    [
      { state: 'missing', condition: 'c', next: 'n' },
      { state: 'done', verified: true },
    ],
    [
      { state: 'unavailable', reason: 'gone' },
      { state: 'done', verified: true },
    ],
    [
      { state: 'basis-unavailable', reason: 'the row is not there' },
      { state: 'done', verified: false, note: 'the row is not there' },
    ],
  ] as const)('settles a waking by whether %j was told now', (now, settled) => {
    expect(settledOnWake(now)).toEqual(settled)
  })
})
