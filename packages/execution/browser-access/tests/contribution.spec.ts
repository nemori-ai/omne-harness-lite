import { describe, expect, it } from 'vitest'
import { parseInstant } from '@omne-harness/utc-instant'
import { NAMES, OTHER, SAMPLES, SESSION, THROWS, reach, world } from './fixtures/world.ts'

const parsed = parseInstant('2026-12-18T00:00:00Z')
if (!parsed.ok) throw new Error('the instant of the case')
const AT = parsed.value

const site = { url: 'http://site.test/', title: 'Site', scope: 'scope-1', busy: true }
const agentTab = { tab: 't1', ...site, hold: { holder: 'agent', locked: false } } as const
const cardTab = {
  tab: 't2',
  ...site,
  hold: { holder: 'person', locked: true, operating: false, why: 'card', token: 'k' },
} as const
const turned = (notice: string | null) => reach({ scope: 'scope-1', notice })
const told = (agent: string) => ({ outcome: 'succeeded', body: { agent } })
const NOT_FOUND = { outcome: 'not-found', body: {} }
const DONE = { outcome: 'succeeded', body: {} }
const conflict = (reason: string) => ({ outcome: 'conflict', body: { reason } })
const KEPT = ['list-remembered', 'list-sites', 'replace-remembered', 'delete-remembered'] as const
const ON_BROWSER = NAMES.filter(name => !(KEPT as readonly string[]).includes(name))

describe('the first three steps', () => {
  it.each([
    ['a login that may not act for the tenant', 'denied', 'denied'],
    ['an identity that cannot answer', 'basis-unavailable', 'basis-unavailable'],
    ['an identity that throws', 'throws', 'basis-unavailable'],
  ] as const)('%s stops every operation before the browser', async (_label, login, outcome) => {
    const w = world()
    w.state.login = login
    for (const name of NAMES)
      expect([name, await w.call(name, SAMPLES[name])]).toEqual([name, { outcome }])
    expect(w.state.asked).toEqual([])
    expect(w.state.scoped).toEqual([])
  })

  it('answers an unavailable basis while the browser is not reached, after the login is checked', async () => {
    const w = world()
    w.state.reachable = false
    for (const name of ON_BROWSER)
      expect([name, await w.call(name, SAMPLES[name])]).toEqual([
        name,
        { outcome: 'basis-unavailable' },
      ])
    expect(w.state.logins).toHaveLength(ON_BROWSER.length)
  })

  it('refuses another tenant with the same bytes as any other refusal', async () => {
    const w = world()
    w.state.login = 'denied'
    for (const name of NAMES)
      expect(JSON.stringify(await w.call(name, { ...SAMPLES[name], tenant: OTHER }))).toBe(
        JSON.stringify({ outcome: 'denied' }),
      )
  })
})

describe('list-tabs', () => {
  it('answers an unavailable basis while the sessions are not reached', async () => {
    const w = world()
    w.state.scope = 'not-there'
    w.answers('list', reach([agentTab]))
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual({
      outcome: 'basis-unavailable',
    })
  })

  it('lists the tabs of the session and of those it sent out, each by the session that opened it, and no other', async () => {
    const w = world()
    const child = 'b'.repeat(64)
    w.state.places = new Map<string, { session: string } | 'elsewhere' | 'unknown'>([
      ['scope-1', { session: SESSION }],
      ['scope-2', { session: child }],
      ['scope-3', 'elsewhere'],
      ['scope-4', 'unknown'],
    ])
    const at = (tab: string, scope: string) => ({ ...agentTab, tab, scope })
    w.answers(
      'list',
      reach([
        agentTab,
        cardTab,
        at('t3', 'scope-2'),
        at('t4', 'scope-3'),
        at('t5', 'scope-4'),
        at('t6', 'scope-5'),
      ]),
    )
    const shown = { url: 'http://site.test/', title: 'Site', busy: true }
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual({
      outcome: 'succeeded',
      body: {
        tabs: [
          { tab: 't1', ...shown, session: SESSION, hold: { holder: 'agent', locked: false } },
          {
            tab: 't2',
            ...shown,
            session: SESSION,
            hold: { holder: 'person', locked: true, operating: false, why: 'card' },
          },
          { tab: 't3', ...shown, session: child, hold: { holder: 'agent', locked: false } },
        ],
        unplaced: 2,
      },
    })
    expect(w.state.scoped).toEqual([{ principal: w.principal, session: SESSION }])
  })

  it.each([
    ['denied', 'denied'],
    ['unavailable', 'basis-unavailable'],
    ['throws', 'basis-unavailable'],
  ] as const)('answers sessions read as %s with %s', async (placing, outcome) => {
    const w = world()
    w.state.placing = placing
    w.answers('list', reach([agentTab]))
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual({ outcome })
  })

  it.each([
    [{ kind: 'absent' }, { outcome: 'succeeded', body: { tabs: [], unplaced: 0 } }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown' }, { outcome: 'basis-unavailable' }],
    [THROWS, { outcome: 'basis-unavailable' }],
  ] as const)('answers a browser that answered %o as %o', async (reached, answer) => {
    const w = world()
    w.answers('list', reached)
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual(answer)
  })
})

describe('read-tab', () => {
  it('answers the tab and the session that opened it', async () => {
    const w = world()
    w.answers('list', reach([cardTab, agentTab]))
    expect(await w.call('read-tab', SAMPLES['read-tab'])).toEqual({
      outcome: 'succeeded',
      body: {
        tab: 't1',
        url: 'http://site.test/',
        title: 'Site',
        busy: true,
        session: SESSION,
        hold: { holder: 'agent', locked: false },
      },
    })
  })

  it.each([
    [reach([cardTab]), { outcome: 'not-found', body: {} }],
    [{ kind: 'absent' }, { outcome: 'not-found', body: {} }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown' }, { outcome: 'basis-unavailable' }],
    [THROWS, { outcome: 'basis-unavailable' }],
  ] as const)('answers a browser that answered %o as %o', async (reached, answer) => {
    const w = world()
    w.answers('list', reached as never)
    expect(await w.call('read-tab', SAMPLES['read-tab'])).toEqual(answer)
  })

  it('does not name a tab whose session it cannot tell', async () => {
    for (const told of ['throws', 'placed'] as const) {
      const w = world()
      w.state.placing = told
      w.state.places = new Map([['scope-1', 'unknown']])
      w.answers('list', reach([agentTab]))
      expect(await w.call('read-tab', SAMPLES['read-tab'])).toEqual({
        outcome: 'basis-unavailable',
      })
    }
  })
})

describe('open-tab', () => {
  it('opens in the scope of the session, as the tenant set it, at the address or blank', async () => {
    const w = world()
    w.answers('open', reach({ kind: 'done', value: 't9' }), reach({ kind: 'done', value: 't8' }))
    expect(await w.call('open-tab', SAMPLES['open-tab'])).toEqual({
      outcome: 'succeeded',
      body: { tab: 't9' },
    })
    await w.call('open-tab', { session: SESSION })
    const chosen = { identity: 'tenant', returnAfterMs: 60_000 }
    expect(w.state.asked.map(each => each.args.slice(1))).toEqual([
      ['scope-1', { ...chosen, url: 'https://site.test/' }],
      ['scope-1', { ...chosen, url: null }],
    ])
  })

  it.each([
    [reach({ kind: 'rejected', reason: 'capacity' }), conflict('no-room')],
    [reach({ kind: 'rejected', reason: 'invalidInput' }), { outcome: 'invalid', body: {} }],
    [reach({ kind: 'rejected', reason: 'unavailable' }), { outcome: 'basis-unavailable' }],
    [reach({ kind: 'unknown' }), { outcome: 'unknown' }],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
    [{ kind: 'absent' }, { outcome: 'basis-unavailable' }],
    [THROWS, { outcome: 'unknown' }],
  ] as const)('answers a browser that answered %o as %o', async (reached, answer) => {
    const w = world()
    w.answers('open', reached as never)
    expect(await w.call('open-tab', SAMPLES['open-tab'])).toEqual(answer)
  })

  it.each([
    [{ kind: 'denied' }, { outcome: 'denied' }],
    [{ kind: 'ended' }, conflict('session-ended')],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    ['throws', { outcome: 'basis-unavailable' }],
    ['not-there', { outcome: 'basis-unavailable' }],
  ] as const)('opens nothing for a session read as %o', async (scope, answer) => {
    const w = world()
    w.state.scope = scope
    expect(await w.call('open-tab', SAMPLES['open-tab'])).toEqual(answer)
    expect(w.state.asked).toEqual([])
  })

  it('opens and takes nothing while the settings cannot be read', async () => {
    const w = world()
    w.state.returnAfterMs = 'throws'
    expect(await w.call('open-tab', SAMPLES['open-tab'])).toEqual({ outcome: 'basis-unavailable' })
    expect(await w.call('take-tab', { tab: 't1' })).toEqual({ outcome: 'unknown' })
    expect(w.state.asked).toEqual([])
  })
})

describe('taking a tab over, locking and closing it', () => {
  const TURNS = [
    ['take-tab', 'take', 'taken'],
    ['lock-tab', 'lock', 'locked'],
    ['close-tab', 'close', 'closed'],
  ] as const

  it.each(TURNS)(
    '%s tells the agent whose tab it was, by the name of the turn',
    async (name, op, of) => {
      const w = world()
      w.answers(op, turned('n-1'))
      w.answers('heard', reach('noted'))
      expect(await w.call(name, { tab: 't1' })).toEqual(told('told'))
      expect(w.state.notices).toEqual([{ name: 'n-1', scope: 'scope-1', tab: 't1', of }])
      expect(w.state.asked.map(each => each.op)).toEqual(op === 'close' ? [op] : [op, 'heard'])
      if (op !== 'close') expect(w.state.asked[1]?.args.slice(1)).toEqual(['t1', 'n-1', true])
    },
  )

  it.each(TURNS)('%s with nothing to tell tells nobody', async (name, op) => {
    const w = world()
    w.answers(op, turned(null))
    expect(await w.call(name, { tab: 't1' })).toEqual(told('not-needed'))
    expect(w.state.notices).toEqual([])
  })

  it('is done though the agent could not be told, says so, and is not marked as heard', async () => {
    for (const heard of ['not-told', 'throws', 'not-there'] as const) {
      const w = world()
      w.state.heard = heard
      w.answers('take', turned('n-1'))
      expect(await w.call('take-tab', { tab: 't1' })).toEqual(told('not-told'))
      expect(w.state.asked.map(each => each.op)).toEqual(['take'])
    }
  })

  it('marks an agent that was not at work as heard, and as having nothing to go on with', async () => {
    const w = world()
    w.state.heard = 'idle'
    w.answers('take', turned('n-1'))
    w.answers('heard', THROWS)
    expect(await w.call('take-tab', { tab: 't1' })).toEqual(told('not-needed'))
    expect(w.state.asked[1]?.args).toEqual([expect.anything(), 't1', 'n-1', false])
  })

  it.each(TURNS)('%s answers no tab, and a browser that did not answer', async (name, op) => {
    for (const [reached, answer] of [
      [reach('not-found'), NOT_FOUND],
      [{ kind: 'absent' }, NOT_FOUND],
      [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
      [{ kind: 'unknown' }, { outcome: 'unknown' }],
      [THROWS, { outcome: 'unknown' }],
    ] as const) {
      const w = world()
      w.answers(op, reached as never)
      expect(await w.call(name, { tab: 't1' })).toEqual(answer)
    }
  })

  it('unlocks without a word to the agent', async () => {
    const w = world()
    w.answers('unlock', reach('unlocked'), reach('not-found'), { kind: 'unknown' })
    expect(await w.call('unlock-tab', { tab: 't1' })).toEqual(DONE)
    expect(await w.call('unlock-tab', { tab: 't1' })).toEqual(NOT_FOUND)
    expect(await w.call('unlock-tab', { tab: 't1' })).toEqual({ outcome: 'unknown' })
    expect(w.state.notices).toEqual([])
  })
})

describe('return-tab', () => {
  const back = (notice: string | null, did?: 'done' | 'cannot') =>
    reach({
      scope: 'scope-1',
      notice,
      reply: did === undefined ? null : { token: 'k', did, stopped: true },
    } as const)
  const turned = (notice: string | null) => reach({ scope: 'scope-1', notice } as const)

  it('gives the tab back first, answers its card for the login who did, and leaves the rest to its call', async () => {
    for (const did of ['done', 'cannot'] as const) {
      const w = world()
      w.answers('giveBack', back(null, did))
      w.answers('replied', turned(null))
      expect(await w.call('return-tab', { tab: 't1', did })).toEqual(told('told'))
      expect(w.state.cards).toEqual([{ token: 'k', did }])
      expect(w.state.asked.map(({ args }) => args.slice(1))).toEqual([
        ['t1', did],
        ['t1', 'k', true],
      ])
      expect(w.state.notices).toEqual([])
    }
  })

  it('wakes an agent that was cut off where its card is gone, or there was none', async () => {
    const w = world()
    w.state.card = 'gone'
    w.state.heard = 'woken'
    w.answers('giveBack', back(null, 'done'), back('n-3'), back(null))
    w.answers('replied', turned('n-2'))
    w.answers('heard', reach('noted'), reach('noted'))
    const again = () => w.call('return-tab', { tab: 't1', did: 'done' })
    expect(await again()).toEqual(told('told'))
    expect(w.state.asked[1]?.args.slice(1)).toEqual(['t1', 'k', false])
    expect(w.state.notices).toMatchObject([{ name: 'n-2', of: 'returned' }])
    expect(w.state.asked[2]?.args.slice(1)).toEqual(['t1', 'n-2', false])
    expect(await again()).toEqual(told('told'))
    expect(w.state.notices).toMatchObject([{ name: 'n-2' }, { name: 'n-3' }])
    expect(await again()).toEqual(told('not-needed'))
  })

  it('says so while nobody knows whether the card took the answer, and still owes it', async () => {
    for (const [card, answer] of [
      ['waits', conflict('card-waits')],
      ['unknown', { outcome: 'unknown' }],
      ['throws', { outcome: 'unknown' }],
      ['not-there', { outcome: 'unknown' }],
    ] as const) {
      const w = world()
      w.state.card = card
      w.answers('giveBack', back(null, 'done'))
      expect(await w.call('return-tab', { tab: 't1', did: 'done' })).toEqual(answer)
      expect(w.state.asked).toHaveLength(1)
    }
  })

  it('answers no tab, and a browser that did not answer', async () => {
    const w = world()
    const again = () => w.call('return-tab', { tab: 't1', did: 'done' })
    w.answers('giveBack', reach('not-found'), THROWS, { kind: 'absent' })
    expect(await again()).toEqual(NOT_FOUND)
    expect(await again()).toEqual({ outcome: 'unknown' })
    expect(await again()).toEqual(NOT_FOUND)
    w.answers('giveBack', back(null, 'done'), back(null, 'done'))
    w.answers('replied', reach('not-found'), THROWS)
    expect(await again()).toEqual(NOT_FOUND)
    expect(await again()).toEqual({ outcome: 'unknown' })
  })
})

describe('the hands of the person', () => {
  it('hands on input with points as shares of the view and the wheel as one way each', async () => {
    const w = world()
    w.answers('use', reach('done'))
    const at = { x: 2500, y: 20_000 }
    const inputs = [
      { act: 'move', at, held: ['Shift'] },
      { act: 'down', at, button: 'left', clicks: 2 },
      { act: 'wheel', at, up: 30, right: 4 },
      { act: 'visit', url: 'https://site.test/' },
    ]
    expect(await w.call('use-tab', { tab: 't1', by: 'p', number: 3, inputs })).toEqual(DONE)
    const point = { fx: 0.25, fy: 1 }
    expect(w.state.asked[0]?.args[2]).toEqual({
      by: 'p',
      number: 3,
      inputs: [
        { act: 'move', ...point, held: ['Shift'] },
        { act: 'down', button: 'left', clicks: 2, ...point },
        { act: 'wheel', dx: 4, dy: -30, ...point },
        { act: 'visit', url: 'https://site.test/' },
      ],
    })
  })

  it('hands on an answer, and none as a no', async () => {
    const w = world()
    w.answers('answer', reach('done'), reach('done'))
    await w.call('answer-tab', { tab: 't1', ask: 2, answer: { option: 1, text: 'x' } })
    await w.call('answer-tab', { tab: 't1', ask: 3 })
    expect(w.state.asked.map(each => each.args.slice(1))).toEqual([
      ['t1', 2, { index: 1, text: 'x' }],
      ['t1', 3, null],
    ])
  })

  it.each([
    ['use-tab', 'use', 'done', DONE],
    ['use-tab', 'use', 'invalid', { outcome: 'invalid', body: {} }],
    ['use-tab', 'use', 'not-found', NOT_FOUND],
    ['use-tab', 'use', 'not-operating', conflict('not-operating')],
    ['answer-tab', 'answer', 'not-found', NOT_FOUND],
    ['answer-tab', 'answer', 'not-operating', conflict('not-operating')],
    ['hand-file', 'handFile', 'taken', DONE],
    ['hand-file', 'handFile', 'not-found', NOT_FOUND],
    ['hand-file', 'handFile', 'not-in-order', conflict('not-in-order')],
    ['hand-file', 'handFile', 'too-large', conflict('too-large')],
    ['hand-file', 'handFile', 'not-operating', conflict('not-operating')],
  ] as const)('%s: the browser %s says %s', async (name, op, says, answer) => {
    const w = world()
    w.answers(op, reach(says) as never)
    expect(await w.call(name, SAMPLES[name])).toEqual(answer)
    w.answers(op, THROWS)
    expect(await w.call(name, SAMPLES[name])).toEqual({ outcome: 'unknown' })
  })
})

describe('what the browser remembers for the tenant', () => {
  it('lists each site and name with when it was remembered, and leaves the time out where none was kept', async () => {
    const w = world()
    w.state.entries = [
      {
        site: 'https://a.test',
        name: 'password',
        rememberedAt: AT,
      },
      { site: 'https://a.test', name: 'user', rememberedAt: null },
    ]
    expect(await w.call('list-remembered', {})).toEqual({
      outcome: 'succeeded',
      body: {
        entries: [
          { site: 'https://a.test', name: 'password', rememberedAt: '2026-12-18T00:00:00Z' },
          { site: 'https://a.test', name: 'user' },
        ],
      },
    })
  })

  it('lists the sites of the shared login state with how each came to have one, and never a value', async () => {
    const w = world()
    w.state.sites = [
      { site: 'ads.test', how: 'other', usedAt: null },
      { site: 'x.test', how: 'used', usedAt: AT },
    ]
    expect(await w.call('list-sites', {})).toEqual({
      outcome: 'succeeded',
      body: {
        sites: [
          { site: 'ads.test', how: 'other' },
          { site: 'x.test', how: 'used', usedAt: '2026-12-18T00:00:00Z' },
        ],
      },
    })
    expect(w.state.asked).toEqual([])
  })

  it.each(['unavailable', 'throws'] as const)(
    'answers an unavailable basis when the custody %s',
    async how => {
      const w = world()
      w.state.entries = how
      w.state.sites = how
      expect(await w.call('list-remembered', {})).toEqual({ outcome: 'basis-unavailable' })
      expect(await w.call('list-sites', {})).toEqual({ outcome: 'basis-unavailable' })
    },
  )

  it('answers an unavailable basis for every kept operation while the custody is not served', async () => {
    const w = world()
    w.state.kept = false
    for (const name of KEPT)
      expect([name, await w.call(name, SAMPLES[name])]).toEqual([
        name,
        { outcome: 'basis-unavailable' },
      ])
    expect(w.state.written).toEqual([])
  })

  it.each([
    ['done', DONE],
    ['not-found', NOT_FOUND],
    ['not-written', { outcome: 'not-committed', body: {} }],
    ['invalid', { outcome: 'invalid', body: {} }],
    ['denied', { outcome: 'denied' }],
    ['unconfirmed', { outcome: 'unknown' }],
    ['throws', { outcome: 'unknown' }],
  ] as const)(
    'answers a replace and a delete the custody answered %s with %o',
    async (answer, outcome) => {
      const w = world()
      w.state.writes = [answer, answer]
      expect(await w.call('replace-remembered', SAMPLES['replace-remembered'])).toEqual(outcome)
      expect(await w.call('delete-remembered', SAMPLES['delete-remembered'])).toEqual(outcome)
      expect(w.state.written).toEqual([
        [expect.anything(), 'https://site.test', 'password', 'new'],
        [expect.anything(), 'https://site.test', 'password'],
      ])
    },
  )
})

describe('clearing the login state the tenant’s sessions share', () => {
  it.each([
    [reach('cleared' as const), DONE],
    [reach('unavailable' as const), { outcome: 'unknown' }],
    [{ kind: 'unavailable' } as const, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown' } as const, { outcome: 'unknown' }],
    [{ kind: 'absent' } as const, { outcome: 'unknown' }],
    [THROWS, { outcome: 'unknown' }],
  ] as const)('answers %o as %o, asked where the browser is', async (answer, outcome) => {
    const w = world()
    w.answers('clearIdentity', answer)
    expect(await w.call('clear-identity', {})).toEqual(outcome)
    expect(w.state.asked.map(each => each.op)).toEqual(['clearIdentity'])
  })
})
