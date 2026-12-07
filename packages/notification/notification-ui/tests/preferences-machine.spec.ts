import { describe, expect, it } from 'vitest'
import { plainOf, treeOf } from '../src/model/json-tree.ts'
import {
  FOCUS_LANDING,
  INITIAL,
  STRATEGY_LANDING,
  TEXTS,
  destinationLanding,
  destinationsOf,
  latestAddOf,
  shownStrategyOf,
  step,
  subscriptionLanding,
  subscriptionsOf,
  typeRowsOf,
  type Effect,
  type Event,
  type State,
  type Write,
  type Written,
} from '../src/model/preferences-machine.ts'
import {
  CHANNELS,
  SOURCES,
  TIERED,
  destination,
  strategyBody,
  subscription,
} from './fixtures/preferences.ts'

function run(events: readonly Event[], from: State = INITIAL) {
  let state = from
  const effects: Effect[] = []
  for (const event of events) {
    const next = step(state, event)
    state = next.state
    effects.push(...next.effects)
  }
  return { state, effects }
}

const ALL = { kind: 'all' } as const
const SUBJECT = { kind: 'subject', equals: 'x' } as const
const PREFIX = { kind: 'subject-prefix', prefix: 'y/' } as const
const ok = <B>(body: B) => ({ outcome: 'succeeded', body }) as const
const subscriptionsRead = (token: number, sources: any, subscriptions: any): Event => ({
  kind: 'subscriptions-read',
  token,
  sources,
  subscriptions,
  tenant: null,
})
const strategyRead = (token: number, answer: any): Event => ({
  kind: 'strategy-read',
  token,
  answer,
})
const destinationsRead = (token: number, destinations: any, channels: any): Event => ({
  kind: 'destinations-read',
  token,
  destinations,
  channels,
})
const CHOSEN = { kind: 'notification.tiered', params: treeOf(TIERED) }
const OPENED = run([{ kind: 'open' }])
const READY = run(
  [
    subscriptionsRead(
      1,
      ok({ sources: SOURCES }),
      ok({ subscriptions: [subscription('done', SUBJECT, 'strong')] }),
    ),
    strategyRead(2, ok(strategyBody(TIERED, { chosen: CHOSEN }))),
    destinationsRead(3, ok({ destinations: [destination('d1')] }), ok({ channels: CHANNELS })),
  ],
  OPENED.state,
).state

describe('reading the three panes', () => {
  it('opening reads every pane once and shows each as loading', () => {
    expect(OPENED.effects).toEqual([
      { kind: 'read', pane: 'subscriptions', token: 1 },
      { kind: 'read', pane: 'strategy', token: 2 },
      { kind: 'read', pane: 'destinations', token: 3 },
    ])
    expect(OPENED.state.subscriptions.status).toBe('loading')
    expect(OPENED.state.strategy.status).toBe('loading')
    expect(OPENED.state.destinations.status).toBe('loading')
    expect(INITIAL.subscriptions.status).toBe('idle')
    expect(run([{ kind: 'open' }], OPENED.state).effects).toEqual([])
  })

  const failures = [
    { outcome: 'unavailable' },
    { outcome: 'denied' },
    { outcome: 'basis-unavailable' },
  ]
  const readCases = [
    {
      pane: 'subscriptions',
      good: subscriptionsRead(1, ok({ sources: SOURCES }), ok({ subscriptions: [] })),
      bad: (failure: any) => subscriptionsRead(1, ok({ sources: SOURCES }), failure),
    },
    {
      pane: 'strategy',
      good: strategyRead(2, ok(strategyBody())),
      bad: (failure: any) => strategyRead(2, failure),
    },
    {
      pane: 'destinations',
      good: destinationsRead(3, ok({ destinations: [] }), ok({ channels: CHANNELS })),
      bad: (failure: any) => destinationsRead(3, failure, ok({ channels: CHANNELS })),
    },
  ] as const

  it.each(readCases)('the $pane pane is ready when read, unreadable when not, alone', c => {
    expect(run([c.good], OPENED.state).state[c.pane].status).toBe('ready')
    for (const failure of failures) {
      const failed = run([c.bad(failure)], OPENED.state).state
      expect(failed[c.pane].status).toBe('unreadable')
      for (const other of ['subscriptions', 'strategy', 'destinations'] as const)
        if (other !== c.pane) expect(failed[other].status).toBe('loading')
      const retried = run([{ kind: 'retry', pane: c.pane }], failed)
      expect(retried.effects).toEqual([{ kind: 'read', pane: c.pane, token: 4 }])
      expect(run([{ kind: 'retry', pane: c.pane }], READY).effects).toEqual([])
    }
  })

  it('an answer to a read that a newer read replaced is not taken', () => {
    const again = run(
      [{ kind: 'retry', pane: 'strategy' }, strategyRead(2, { outcome: 'denied' })],
      OPENED.state,
    )
    expect(again.state.strategy.status).toBe('unreadable')
    expect(run([strategyRead(9, ok(strategyBody()))], again.state).state.strategy.status).toBe(
      'unreadable',
    )
  })

  it('a strategy of another kind, or with params of another shape, is only named', () => {
    const other = run([strategyRead(2, ok(strategyBody({}, {}, 'vendor.custom')))], OPENED.state)
    expect(other.state.strategy.value?.plan).toEqual({ kind: 'other', name: 'vendor.custom' })
    const misshapen = run([strategyRead(2, ok(strategyBody({ strong: 1 })))], OPENED.state)
    expect(misshapen.state.strategy.value?.plan).toEqual({
      kind: 'other',
      name: 'notification.tiered',
    })
    const failure = { kind: 'k', reason: 'r', at: strategyBody().effective.since }
    const ceiling = { windowMs: 1000, max: 2 }
    const tiered = run(
      [strategyRead(2, ok(strategyBody(TIERED, { focus: true, ceiling, failure })))],
      OPENED.state,
    ).state.strategy.value
    expect(tiered).toMatchObject({
      plan: { kind: 'tiered', params: TIERED },
      focus: true,
      ceiling,
      failure,
    })
  })

  it('closing keeps what was read and opening again reads in the background', () => {
    const closed = run([{ kind: 'close' }], READY).state
    expect(closed.strategy.status).toBe('ready')
    const reopened = run([{ kind: 'open' }], closed)
    expect(reopened.state.strategy.status).toBe('ready')
    expect(reopened.effects).toHaveLength(3)
  })
})

describe('what each type of the catalogue comes as', () => {
  it('a subscription to all of a type, else the type’s default, with the subscriptions to its subjects', () => {
    const state = run(
      [
        subscriptionsRead(
          1,
          ok({ sources: SOURCES }),
          ok({
            subscriptions: [
              subscription('done', ALL, 'off'),
              subscription('done', SUBJECT, 'strong'),
              subscription('done', PREFIX, 'weak', { creator: { kind: 'agent', session: 's1' } }),
            ],
          }),
        ),
      ],
      OPENED.state,
    ).state
    const rows = typeRowsOf(state)
    expect(rows.map(row => row.type)).toEqual(['done', 'waiting'])
    expect(rows[0]).toMatchObject({ value: 'off', fromDefault: false, kind: 'event' })
    expect(rows[0]!.subjects).toEqual([
      subscription('done', SUBJECT, 'strong'),
      subscription('done', PREFIX, 'weak', { creator: { kind: 'agent', session: 's1' } }),
    ])
    expect(rows[1]).toMatchObject({
      value: 'strong',
      fromDefault: true,
      kind: 'standing',
      subjects: [],
    })
  })
})

type Case = Readonly<{
  name: string
  write: Write
  landing: string
  view: (state: State) => unknown
  before: unknown
  shown: unknown
  answer: Written['answer']
  after: unknown
}>

const TIERED_2 = { ...TIERED, debounceMs: 5 }
const TIERED_3 = { ...TIERED, debounceMs: 7 }
const doneValue = (state: State) => typeRowsOf(state)[0]!.value
const subjects = (state: State) => subscriptionsOf(state).filter(item => item.scope.kind !== 'all')
const plan = (state: State) => shownStrategyOf(state)?.plan
const ids = (state: State) => destinationsOf(state).map(item => [item.id, item.minLevel])

const CASES: readonly Case[] = [
  {
    name: 'set a type',
    write: {
      kind: 'subscription',
      source: 'demo.things',
      type: 'done',
      scope: ALL,
      level: 'strong',
      note: null,
    },
    landing: subscriptionLanding('demo.things', 'done', ALL),
    view: state => [
      doneValue(state),
      subscriptionsOf(state).find(item => item.scope.kind === 'all')?.note,
    ],
    before: ['weak', undefined],
    shown: ['strong', null],
    answer: ok(subscription('done', ALL, 'strong', { note: '服务端的' })),
    after: ['strong', '服务端的'],
  },
  {
    name: 'remove a subject',
    write: { kind: 'unsubscribe', source: 'demo.things', type: 'done', scope: SUBJECT },
    landing: subscriptionLanding('demo.things', 'done', SUBJECT),
    view: subjects,
    before: [subscription('done', SUBJECT, 'strong')],
    shown: [],
    answer: ok({}),
    after: [],
  },
  {
    name: 'set the strategy',
    write: { kind: 'strategy', params: TIERED_2 },
    landing: STRATEGY_LANDING,
    view: plan,
    before: { kind: 'tiered', params: TIERED },
    shown: { kind: 'tiered', params: TIERED_2 },
    answer: ok(strategyBody(TIERED_3, { chosen: CHOSEN })),
    after: { kind: 'tiered', params: TIERED_3 },
  },
  {
    name: 'go back to the default',
    write: { kind: 'strategy', params: null },
    landing: STRATEGY_LANDING,
    view: state => shownStrategyOf(state)?.chosen,
    before: true,
    shown: false,
    answer: ok(strategyBody()),
    after: false,
  },
  {
    name: 'set focus',
    write: { kind: 'focus', on: true },
    landing: FOCUS_LANDING,
    view: state => [shownStrategyOf(state)?.focus, shownStrategyOf(state)?.revision],
    before: [false, 1],
    shown: [true, 1],
    answer: ok({
      ...strategyBody(TIERED, { focus: true }),
      effective: { ...strategyBody().effective, revision: 2 },
    }),
    after: [true, 2],
  },
  {
    name: 'add a destination',
    write: { kind: 'add-destination', channel: 'mail', address: 'b@example.com', minLevel: 'weak' },
    landing: JSON.stringify(['new-destination', 4]),
    view: ids,
    before: [['d1', 'strong']],
    shown: [
      ['d1', 'strong'],
      [JSON.stringify(['new-destination', 4]), 'weak'],
    ],
    answer: ok(destination('d2', { minLevel: 'weak' })),
    after: [
      ['d1', 'strong'],
      ['d2', 'weak'],
    ],
  },
  {
    name: 'change a destination',
    write: { kind: 'change-destination', id: 'd1', minLevel: 'weak' },
    landing: destinationLanding('d1'),
    view: ids,
    before: [['d1', 'strong']],
    shown: [['d1', 'weak']],
    answer: ok(destination('d1', { minLevel: 'weak' })),
    after: [['d1', 'weak']],
  },
  {
    name: 'remove a destination',
    write: { kind: 'remove-destination', id: 'd1' },
    landing: destinationLanding('d1'),
    view: ids,
    before: [['d1', 'strong']],
    shown: [],
    answer: ok({}),
    after: [],
  },
]

const written = (c: Case, answer: unknown): Event =>
  ({ kind: 'written', landing: c.landing, write: c.write.kind, answer }) as Written

const FAILURES = [
  [{ outcome: 'invalid', body: { reason: 'request' } }, TEXTS.refused],
  [{ outcome: 'denied' }, TEXTS.denied],
  [{ outcome: 'unavailable' }, TEXTS.unavailable],
  [{ outcome: 'basis-unavailable' }, TEXTS.unavailable],
  [{ outcome: 'protocol-rejected' }, TEXTS.unavailable],
] as const

describe('one write, the same way for every kind', () => {
  it.each(CASES)('$name: shown at once, then what the server answered', c => {
    expect(c.view(READY)).toEqual(c.before)
    const sent = run([{ kind: 'write', write: c.write }], READY)
    expect(sent.effects).toEqual([{ kind: 'write', landing: c.landing, write: c.write }])
    expect(sent.state.attachments[c.landing]).toEqual({ kind: 'pending', write: c.write })
    expect(c.view(sent.state)).toEqual(c.shown)
    for (const answer of [c.answer, { ...c.answer, outcome: 'no-change' }]) {
      const settled = run([written(c, answer)], sent.state).state
      expect(settled.attachments[c.landing]).toEqual({ kind: 'settled' })
      expect(c.view(settled)).toEqual(c.after)
    }
  })

  it.each(CASES)('$name: a refusal shows the old value again and says why', c => {
    const sent = run([{ kind: 'write', write: c.write }], READY).state
    for (const [answer, text] of FAILURES) {
      const failed = run([written(c, answer)], sent)
      expect(failed.effects).toEqual([])
      expect(failed.state.attachments[c.landing]).toEqual({ kind: 'failed', text })
      expect(c.view(failed.state)).toEqual(c.before)
    }
  })

  it.each(CASES)('$name: an unknown result shows the old value and reads the pane again', c => {
    const sent = run([{ kind: 'write', write: c.write }], READY).state
    for (const outcome of ['unknown', 'uncertain']) {
      const unknown = run([written(c, { outcome })], sent)
      expect(unknown.state.attachments[c.landing]).toEqual({ kind: 'failed', text: TEXTS.unknown })
      expect(c.view(unknown.state)).toEqual(c.before)
      expect(unknown.effects).toEqual([
        { kind: 'read', pane: expect.any(String), token: expect.any(Number) },
      ])
    }
  })

  it.each(CASES)('$name: a second write to a landing that waits is not sent', c => {
    const sent = run([{ kind: 'write', write: c.write }], READY).state
    if (c.write.kind === 'add-destination') return
    const again = run([{ kind: 'write', write: c.write }], sent)
    expect(again.effects).toEqual([])
    expect(again.state).toBe(sent)
  })

  it('writes to different landings do not touch each other', () => {
    const [set, , strategy, , focus] = CASES as [Case, Case, Case, Case, Case]
    const sent = run(
      [
        { kind: 'write', write: set.write },
        { kind: 'write', write: strategy.write },
        { kind: 'write', write: focus.write },
      ],
      READY,
    )
    expect(sent.effects).toHaveLength(3)
    const mixed = run(
      [written(strategy, { outcome: 'denied' }), written(focus, focus.answer)],
      sent.state,
    ).state
    expect(plan(mixed)).toEqual(strategy.before)
    expect(shownStrategyOf(mixed)?.focus).toBe(true)
    expect(doneValue(mixed)).toBe('strong')
    expect(mixed.attachments[subscriptionLanding('demo.things', 'done', ALL)]?.kind).toBe('pending')
  })

  it('each reason the domain gives is said in its own words', () => {
    const [set, , strategy, , , add, change, remove] = CASES as Case[] as [
      Case,
      Case,
      Case,
      Case,
      Case,
      Case,
      Case,
      Case,
    ]
    const said = (c: Case, answer: unknown) => {
      const sent = run([{ kind: 'write', write: c.write }], READY).state
      const held = run([written(c, answer)], sent).state.attachments[c.landing]
      return held?.kind === 'failed' ? held.text : null
    }
    const reason = (value: string, why?: string) => ({
      outcome: 'invalid',
      body: { reason: value, why },
    })
    expect(said(set, reason('term-in-past'))).toBe('期限已过')
    expect(said(set, reason('not-subscribable'))).toBe('这一类不许订')
    expect(said(set, reason('scope-does-not-fit'))).toBe('范围与这一类的对象不合')
    expect(said(strategy, reason('not-usable', 'two batches have one name'))).toBe(
      '这样设不能用：two batches have one name',
    )
    expect(said(strategy, reason('not-usable', ''))).toBe('这样设不能用')
    expect(said(strategy, reason('unknown-kind', ''))).toBe('这种提醒方式现在不可用')
    expect(said(strategy, reason('request', ''))).toBe('这个值不能用')
    expect(said(add, reason('address'))).toBe('这个渠道不收这样的地址')
    expect(said(change, { outcome: 'not-found' })).toBe('这个去处已经不在了')
    expect(said(remove, { outcome: 'not-writable' })).toBe('这个去处不能删')
  })

  it('a subscription on a scope that is closed is held as told, with no failure and nothing read again', () => {
    const [set] = CASES as Case[] as [Case]
    const sent = run([{ kind: 'write', write: set.write }], READY).state
    const answer = { outcome: 'invalid', body: { reason: 'request', detail: 'scope-closed' } }
    const after = run([written(set, answer)], sent)
    expect(after.state.attachments[set.landing]).toEqual({
      kind: 'told',
      text: '这一份已经关了，不再收订阅',
    })
    expect(after.effects).toEqual([])
  })

  it('closing clears what writes came to and keeps those still waiting', () => {
    const [set, , strategy, , focus] = CASES as [Case, Case, Case, Case, Case]
    const state = run(
      [
        { kind: 'write', write: set.write },
        { kind: 'write', write: strategy.write },
        { kind: 'write', write: focus.write },
        written(strategy, { outcome: 'denied' }),
        written(focus, focus.answer),
        { kind: 'close' },
      ],
      READY,
    ).state
    expect(Object.keys(state.attachments)).toEqual([set.landing])
    expect(run([{ kind: 'open' }], state).state.attachments).toEqual(state.attachments)
  })
})

describe('the params of a strategy as a JSON tree', () => {
  it('go to a tree and come back the same', () => {
    expect(plainOf(treeOf(TIERED))).toEqual(TIERED)
    expect(treeOf({ a: [1, true, null, 'x'] })).toEqual({
      kind: 'object',
      entries: [
        {
          key: 'a',
          value: {
            kind: 'array',
            items: [
              { kind: 'number', lexeme: '1' },
              { kind: 'boolean', value: true },
              { kind: 'null' },
              { kind: 'string', value: 'x' },
            ],
          },
        },
      ],
    })
    expect(() => treeOf(Number.NaN)).toThrow(TypeError)
  })
})

describe('the destination added last', () => {
  const add = (address: string): Event => ({
    kind: 'write',
    write: { kind: 'add-destination', channel: 'mail', address, minLevel: 'weak' },
  })
  const refused = (landing: string): Event => ({
    kind: 'written',
    landing,
    write: 'add-destination',
    answer: { outcome: 'invalid', body: { reason: 'address' } } as never,
  })

  it('is nothing before any is added, and waits while the first is on its way', () => {
    expect(latestAddOf(READY)).toBeUndefined()
    const first = add('a')
    expect(latestAddOf(run([first], READY).state)).toEqual({
      kind: 'pending',
      write: (first as Extract<Event, { kind: 'write' }>).write,
    })
  })

  it('is what became of the latest one, whatever became of those before it', () => {
    const one = JSON.stringify(['new-destination', 4])
    const two = JSON.stringify(['new-destination', 5])
    const failed = run([add('a'), refused(one)], READY).state
    expect(latestAddOf(failed)).toEqual({ kind: 'failed', text: TEXTS.address })
    const again = run([add('b')], failed).state
    expect(latestAddOf(again)).toMatchObject({ kind: 'pending' })
    expect(latestAddOf(run([refused(two)], again).state)).toEqual({
      kind: 'failed',
      text: TEXTS.address,
    })
    const changed = run(
      [{ kind: 'write', write: { kind: 'remove-destination', id: 'd1' } }],
      failed,
    ).state
    expect(latestAddOf(changed)).toEqual({ kind: 'failed', text: TEXTS.address })
  })
})

describe('what the machine keeps to itself', () => {
  const SUB_A = subscription('done', SUBJECT, 'strong')
  const SUB_B = subscription('done', SUBJECT, 'weak', { source: 'other.src' })
  const SUB_C = subscription('waiting', SUBJECT, 'weak')
  const SUB_D = subscription('done', PREFIX, 'off')
  const FOUR = run(
    [
      subscriptionsRead(
        1,
        ok({ sources: SOURCES }),
        ok({ subscriptions: [SUB_A, SUB_B, SUB_C, SUB_D] }),
      ),
    ],
    OPENED.state,
  ).state
  const SET_A: Write = {
    kind: 'subscription',
    source: 'demo.things',
    type: 'done',
    scope: SUBJECT,
    level: 'weak',
    note: null,
  }
  const LANDING_A = subscriptionLanding('demo.things', 'done', SUBJECT)
  const settledWith = (landing: string, kind: Written['write'], answer: unknown): Event =>
    ({ kind: 'written', landing, write: kind, answer }) as Written
  const held = (state: State) => state.subscriptions.value?.subscriptions

  it('what the server answered takes out or replaces only the one of the same key', () => {
    const gone = run(
      [
        {
          kind: 'write',
          write: { kind: 'unsubscribe', source: 'demo.things', type: 'done', scope: SUBJECT },
        },
        settledWith(LANDING_A, 'unsubscribe', ok({})),
      ],
      FOUR,
    ).state
    expect(held(gone)).toEqual([SUB_B, SUB_C, SUB_D])
    const put = subscription('done', SUBJECT, 'weak', { note: 'n' })
    const replaced = run(
      [{ kind: 'write', write: SET_A }, settledWith(LANDING_A, 'subscription', ok(put))],
      FOUR,
    ).state
    expect(held(replaced)).toEqual([SUB_B, SUB_C, SUB_D, put])
  })

  it('an answer for another kind of write at the same landing changes nothing it holds', () => {
    const sent = run([{ kind: 'write', write: SET_A }], FOUR).state
    const wrong = run([settledWith(LANDING_A, 'unsubscribe', ok({}))], sent).state
    expect(held(wrong)).toEqual([SUB_A, SUB_B, SUB_C, SUB_D])
    expect(wrong.attachments[LANDING_A]).toEqual({ kind: 'settled' })
    const places = run(
      [
        destinationsRead(
          3,
          ok({ destinations: [destination('d1'), destination('d2')] }),
          ok({ channels: CHANNELS }),
        ),
      ],
      OPENED.state,
    ).state
    const changing = run(
      [{ kind: 'write', write: { kind: 'change-destination', id: 'd1', minLevel: 'weak' } }],
      places,
    ).state
    const kept = run(
      [settledWith(destinationLanding('d1'), 'remove-destination', ok({}))],
      changing,
    ).state
    expect(kept.destinations.value?.destinations).toEqual([destination('d1'), destination('d2')])
  })

  it('answers that land before anything was read are settled without a value', () => {
    const answers: [Write, Written['write'], unknown, string][] = [
      [SET_A, 'subscription', ok(SUB_A), LANDING_A],
      [
        { kind: 'unsubscribe', source: 'demo.things', type: 'done', scope: SUBJECT },
        'unsubscribe',
        ok({}),
        LANDING_A,
      ],
      [
        { kind: 'change-destination', id: 'd1', minLevel: 'weak' },
        'change-destination',
        ok(destination('d1')),
        destinationLanding('d1'),
      ],
      [
        { kind: 'remove-destination', id: 'd1' },
        'remove-destination',
        ok({}),
        destinationLanding('d1'),
      ],
    ]
    for (const [write, kind, answer, landing] of answers) {
      const settled = run(
        [{ kind: 'write', write }, settledWith(landing, kind, answer)],
        OPENED.state,
      ).state
      expect(settled.attachments[landing]).toEqual({ kind: 'settled' })
      expect(settled.subscriptions.value).toBeNull()
      expect(settled.destinations.value).toBeNull()
    }
  })

  it('an answer for a landing that is not waiting is ignored', () => {
    const answer = settledWith(STRATEGY_LANDING, 'strategy', ok(strategyBody(TIERED_2)))
    expect(step(READY, answer).state).toBe(READY)
    const sent = run(
      [{ kind: 'write', write: { kind: 'strategy', params: TIERED_3 } }, answer],
      READY,
    ).state
    expect(step(sent, answer).state).toBe(sent)
  })

  it('closing when closed changes nothing, even with failed writes', () => {
    const focus: Write = { kind: 'focus', on: true }
    const failed = run(
      [
        { kind: 'write', write: focus },
        { kind: 'close' },
        settledWith(FOCUS_LANDING, 'focus', { outcome: 'denied' }),
      ],
      READY,
    ).state
    expect(failed.open).toBe(false)
    expect(failed.attachments[FOCUS_LANDING]).toEqual({ kind: 'failed', text: TEXTS.denied })
    expect(step(failed, { kind: 'close' }).state).toBe(failed)
  })

  it('only adding a destination takes a number for its landing', () => {
    const set = run([{ kind: 'write', write: SET_A }], READY).state
    expect(set.tokens).toBe(READY.tokens)
    const add: Write = { kind: 'add-destination', channel: 'mail', address: 'q', minLevel: 'weak' }
    expect(run([{ kind: 'write', write: add }], set).state.tokens).toBe(READY.tokens + 1)
  })

  it('a strategy of another kind is only named, whatever shape its params have', () => {
    const state = run(
      [strategyRead(2, ok(strategyBody(TIERED, {}, 'vendor.custom')))],
      OPENED.state,
    ).state
    expect(state.strategy.value?.plan).toEqual({ kind: 'other', name: 'vendor.custom' })
  })

  it('a pane is unreadable when either of its two answers failed', () => {
    const down = { outcome: 'unavailable' }
    const subs = ok({ subscriptions: [] })
    const dests = ok({ destinations: [] })
    expect(run([subscriptionsRead(1, down, subs)], OPENED.state).state.subscriptions.status).toBe(
      'unreadable',
    )
    expect(run([destinationsRead(3, dests, down)], OPENED.state).state.destinations.status).toBe(
      'unreadable',
    )
    expect(
      run([destinationsRead(3, down, ok({ channels: CHANNELS }))], OPENED.state).state.destinations
        .status,
    ).toBe('unreadable')
  })

  it('the words for a refusal follow its reason', () => {
    const [set, , strategy] = CASES as Case[] as [Case, Case, Case]
    const said = (c: Case, answer: unknown) => {
      const sent = run([{ kind: 'write', write: c.write }], READY).state
      const at = run([written(c, answer)], sent).state.attachments[c.landing]
      return at?.kind === 'failed' ? at.text : null
    }
    const reason = (value: string, why?: string) => ({
      outcome: 'invalid',
      body: { reason: value, why },
    })
    expect(said(strategy, reason('not-usable'))).toBe('这样设不能用')
    expect(said(strategy, reason('unknown-kind', 'x'))).toBe('这种提醒方式现在不可用')
    expect(said(set, reason('denied'))).toBe('这个值不能用')
    expect(said(set, reason(''))).toBe('这个值不能用')
  })
})
