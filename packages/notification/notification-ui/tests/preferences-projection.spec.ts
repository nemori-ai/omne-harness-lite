import { describe, expect, it } from 'vitest'
import {
  FOCUS_LANDING,
  INITIAL,
  STRATEGY_LANDING,
  channelsOf,
  destinationLanding,
  destinationsOf,
  shownStrategyOf,
  step,
  subscriptionLanding,
  subscriptionsOf,
  typeRowsOf,
  type Event,
  type State,
  type Write,
} from '../src/model/preferences-machine.ts'
import {
  CHANNELS,
  SOURCES,
  TIERED,
  destination,
  strategyBody,
  subscription,
} from './fixtures/preferences.ts'

const run = (events: readonly Event[], from: State = INITIAL): State =>
  events.reduce((state, event) => step(state, event).state, from)
const send = (write: Write): Event => ({ kind: 'write', write })
const ok = <B>(body: B) => ({ outcome: 'succeeded', body }) as const

const ALL = { kind: 'all' } as const
const SUBJECT = { kind: 'subject', equals: 'x' } as const
const PREFIX = { kind: 'subject-prefix', prefix: 'y/' } as const
const OTHER = 'other.src'

const OPENED = run([{ kind: 'open' }])
const withSubscriptions = (subscriptions: unknown[], sources: unknown = SOURCES): State =>
  run(
    [
      {
        kind: 'subscriptions-read',
        token: 1,
        sources: ok({ sources }) as never,
        subscriptions: ok({ subscriptions }) as never,
        tenant: null,
      },
    ],
    OPENED,
  )
const withDestinations = (destinations: unknown[]): State =>
  run(
    [
      {
        kind: 'destinations-read',
        token: 3,
        destinations: ok({ destinations }) as never,
        channels: ok({ channels: CHANNELS }) as never,
      },
    ],
    OPENED,
  )
const withStrategy = (body: unknown): State =>
  run([{ kind: 'strategy-read', token: 2, answer: ok(body) as never }], OPENED)

describe('the projections before anything is read', () => {
  it('show nothing, and a write on its way still shows', () => {
    expect(subscriptionsOf(INITIAL)).toEqual([])
    expect(typeRowsOf(INITIAL)).toEqual([])
    expect(destinationsOf(INITIAL)).toEqual([])
    expect(channelsOf(INITIAL)).toEqual([])
    expect(shownStrategyOf(INITIAL)).toBeNull()
    expect(shownStrategyOf(run([send({ kind: 'focus', on: true })], OPENED))).toBeNull()
    const set = run(
      [
        send({
          kind: 'subscription',
          source: 'demo.things',
          type: 'done',
          scope: ALL,
          level: 'strong',
          note: 'n',
        }),
      ],
      OPENED,
    )
    expect(subscriptionsOf(set)).toEqual([subscription('done', ALL, 'strong', { note: 'n' })])
    const adding = run(
      [
        send({
          kind: 'add-destination',
          channel: 'mail',
          address: 'z@example.com',
          minLevel: 'weak',
        }),
      ],
      OPENED,
    )
    expect(destinationsOf(adding)).toEqual([
      destination(JSON.stringify(['new-destination', 4]), {
        address: 'z@example.com',
        minLevel: 'weak',
      }),
    ])
  })

  it('the landings are spelled out', () => {
    expect(subscriptionLanding('s', 't', ALL)).toBe('["subscription","s","t",{"kind":"all"}]')
    expect(STRATEGY_LANDING).toBe('strategy')
    expect(FOCUS_LANDING).toBe('focus')
    expect(destinationLanding('d1')).toBe('["destination","d1"]')
  })

  it('a filter lands on one key whatever order its conditions and values come in', () => {
    const one = subscriptionLanding('s', 't', ALL, [
      { attribute: 'b', in: ['y', 'x'] },
      { attribute: 'a', equals: '1' },
    ])
    const other = subscriptionLanding('s', 't', ALL, [
      { attribute: 'a', in: ['1'] },
      { attribute: 'b', in: ['x', 'y', 'x'] },
    ])
    expect([one, other]).toEqual([
      '["subscription","s","t",{"kind":"all"},"[[\\"a\\",[\\"1\\"]],[\\"b\\",[\\"x\\",\\"y\\"]]]"]',
      one,
    ])
    expect(subscriptionLanding('s', 't', ALL, [])).toBe(subscriptionLanding('s', 't', ALL))
  })
})

describe('subscriptions with writes on their way', () => {
  const A = subscription('done', SUBJECT, 'strong')
  const B = subscription('done', SUBJECT, 'weak', { source: OTHER })
  const C = subscription('waiting', SUBJECT, 'weak')
  const D = subscription('done', PREFIX, 'off')
  const FOUR = withSubscriptions([A, B, C, D])

  it('an unsubscribe takes out only the one of the same source, type and scope', () => {
    const sent = run(
      [send({ kind: 'unsubscribe', source: 'demo.things', type: 'done', scope: SUBJECT })],
      FOUR,
    )
    expect(subscriptionsOf(sent)).toEqual([B, C, D])
  })

  it('a subscription replaces only the one of the same source, type and scope', () => {
    const put = (source: string, type: string, scope: typeof SUBJECT | typeof PREFIX) =>
      subscriptionsOf(
        run(
          [send({ kind: 'subscription', source, type, scope, level: 'strong', note: null })],
          FOUR,
        ),
      )
    const made = (type: string, scope: typeof SUBJECT | typeof PREFIX, source = 'demo.things') =>
      subscription(type, scope, 'strong', { source })
    expect(put('demo.things', 'done', SUBJECT)).toEqual([B, C, D, made('done', SUBJECT)])
    expect(put(OTHER, 'done', SUBJECT)).toEqual([A, C, D, made('done', SUBJECT, OTHER)])
    expect(put('demo.things', 'waiting', SUBJECT)).toEqual([A, B, D, made('waiting', SUBJECT)])
    expect(put('demo.things', 'done', PREFIX)).toEqual([A, B, C, made('done', PREFIX)])
  })

  it('a row counts only the subscriptions of its own source', () => {
    const more = { ...SOURCES[0]!, name: OTHER, label: '另一个来源' }
    const state = withSubscriptions(
      [subscription('done', ALL, 'off'), B, subscription('done', ALL, 'strong', { source: OTHER })],
      [SOURCES[0], more],
    )
    expect(
      typeRowsOf(state).map(row => [
        row.source,
        row.type,
        row.value,
        row.fromDefault,
        row.subjects,
      ]),
    ).toEqual([
      ['demo.things', 'done', 'off', false, []],
      ['demo.things', 'waiting', 'strong', true, []],
      [OTHER, 'done', 'strong', false, [B]],
      [OTHER, 'waiting', 'strong', true, []],
    ])
  })
})

describe('the strategy with a write on its way', () => {
  it('choosing one shows as chosen, the default as not chosen', () => {
    const state = withStrategy(strategyBody(TIERED))
    expect(shownStrategyOf(state)?.chosen).toBe(false)
    const chosen = run([send({ kind: 'strategy', params: { ...TIERED, debounceMs: 5 } })], state)
    expect(shownStrategyOf(chosen)).toEqual({
      ...shownStrategyOf(state),
      chosen: true,
      plan: { kind: 'tiered', params: { ...TIERED, debounceMs: 5 } },
    })
  })
})

describe('destinations with writes on their way', () => {
  const D1 = destination('d1')
  const D2 = destination('d2', { state: 'disabled', minLevel: 'weak', address: 'b@example.com' })
  const BOTH = withDestinations([D1, D2])

  it('a change touches only its own destination and only what it names', () => {
    const shown = (write: Write) => destinationsOf(run([send(write)], BOTH))
    expect(shown({ kind: 'change-destination', id: 'd2', enabled: true })).toEqual([
      D1,
      { ...D2, state: 'enabled' },
    ])
    expect(shown({ kind: 'change-destination', id: 'd2', minLevel: 'strong' })).toEqual([
      D1,
      { ...D2, minLevel: 'strong' },
    ])
    expect(shown({ kind: 'change-destination', id: 'd1', enabled: false })).toEqual([
      { ...D1, state: 'disabled' },
      D2,
    ])
    expect(shown({ kind: 'change-destination', id: 'd1', minLevel: 'weak' })).toEqual([
      { ...D1, minLevel: 'weak' },
      D2,
    ])
    expect(
      shown({ kind: 'change-destination', id: 'd1', minLevel: 'weak', enabled: true }),
    ).toEqual([{ ...D1, minLevel: 'weak' }, D2])
  })

  it('a removal takes out only its own destination', () => {
    expect(destinationsOf(run([send({ kind: 'remove-destination', id: 'd1' })], BOTH))).toEqual([
      D2,
    ])
  })

  it('one on its way to being added stands after the others', () => {
    const adding = run(
      [
        send({
          kind: 'add-destination',
          channel: 'mail',
          address: 'c@example.com',
          minLevel: 'weak',
        }),
      ],
      BOTH,
    )
    expect(destinationsOf(adding)).toEqual([
      D1,
      D2,
      destination(JSON.stringify(['new-destination', 4]), {
        address: 'c@example.com',
        minLevel: 'weak',
      }),
    ])
    expect(channelsOf(adding)).toEqual(CHANNELS)
  })
})
