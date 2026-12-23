import { describe, expect, it } from 'vitest'
import { parseInstant } from '@omne-harness/utc-instant'
import { NAMES, OTHER, SAMPLES, SESSION, THROWS, reach, world } from './fixtures/world.ts'

const parsed = parseInstant('2026-12-18T00:00:00Z')
if (!parsed.ok) throw new Error('the instant of the case')
const AT = parsed.value

const agentTab = { tab: 't1', url: 'http://site.test/', title: 'Site', hold: { holder: 'agent' } }
const cardTab = {
  tab: 't2',
  url: 'http://site.test/2',
  title: '',
  hold: { holder: 'person', window: 'shown', why: 'card', token: 'k' },
} as const
const frame = {
  tab: 't1',
  image: { width: 4, height: 3, mediaType: 'image/png', bytes: new Uint8Array([1, 2, 3]) },
  takenAt: '2026-12-18T00:00:00.000Z',
} as const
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
  it('answers an unavailable basis while the sessions are not reached, and asks no browser', async () => {
    const w = world()
    w.state.scope = 'not-there'
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual({
      outcome: 'basis-unavailable',
    })
    expect(w.state.asked).toEqual([])
  })

  it('reads the scope of the session as the principal, and lists its tabs without the token of a card', async () => {
    const w = world()
    w.answers('tabs', reach([agentTab, cardTab] as never))
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual({
      outcome: 'succeeded',
      body: {
        tabs: [
          { tab: 't1', url: 'http://site.test/', title: 'Site', holder: 'agent' },
          {
            tab: 't2',
            url: 'http://site.test/2',
            title: '',
            holder: 'person',
            window: 'shown',
            why: 'card',
          },
        ],
      },
    })
    expect(w.state.scoped).toEqual([{ principal: w.principal, session: SESSION }])
    expect(w.state.asked).toMatchObject([{ op: 'tabs', args: [expect.anything(), 'scope-1'] }])
  })

  it.each([
    ['a session of another tenant, or none', { kind: 'denied' }, { outcome: 'denied' }],
    ['a session that cannot be read', { kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    ['a read of the session that throws', 'throws', { outcome: 'basis-unavailable' }],
    [
      'a session whose scope ended',
      { kind: 'ended' },
      { outcome: 'succeeded', body: { tabs: [] } },
    ],
  ] as const)('answers %s without asking the browser', async (_name, scope, answer) => {
    const w = world()
    w.state.scope = scope
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual(answer)
    expect(w.state.asked).toEqual([])
  })

  it.each([
    [{ kind: 'absent' }, { outcome: 'succeeded', body: { tabs: [] } }],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown' }, { outcome: 'basis-unavailable' }],
  ] as const)('answers a browser that answered %o as %o', async (reached, answer) => {
    const w = world()
    w.answers('tabs', reached)
    expect(await w.call('list-tabs', SAMPLES['list-tabs'])).toEqual(answer)
  })
})

describe('show-tab', () => {
  it.each([
    ['shown', DONE],
    ['not-present', conflict('not-present')],
    ['failed', conflict('failed')],
    ['not-found', NOT_FOUND],
  ] as const)('answers a browser that says %s', async (said, answer) => {
    const w = world()
    w.answers('show', reach(said))
    expect(await w.call('show-tab', SAMPLES['show-tab'])).toEqual(answer)
  })

  it('hands on whether the person is there, and takes nobody to answer it as not known', async () => {
    const w = world()
    w.answers('show', reach('shown'), reach('not-present'))
    await w.call('show-tab', SAMPLES['show-tab'])
    w.state.present = undefined
    await w.call('show-tab', SAMPLES['show-tab'])
    expect(w.state.asked.map(each => each.args[2])).toEqual(['yes', 'unknown'])
  })

  it.each([
    [{ kind: 'absent' }, NOT_FOUND],
    [{ kind: 'unavailable' }, { outcome: 'basis-unavailable' }],
    [{ kind: 'unknown' }, { outcome: 'unknown' }],
  ] as const)('answers a browser that answered %o as %o', async (reached, answer) => {
    const w = world()
    w.answers('show', reached)
    expect(await w.call('show-tab', SAMPLES['show-tab'])).toEqual(answer)
  })
})

describe('hide-tab', () => {
  it.each([
    [reach('hidden' as const), DONE],
    [reach('not-found' as const), NOT_FOUND],
    [{ kind: 'absent' } as const, NOT_FOUND],
    [{ kind: 'unknown' } as const, { outcome: 'unknown' }],
  ])('answers %o as %o', async (reached, answer) => {
    const w = world()
    w.answers('hide', reached)
    expect(await w.call('hide-tab', SAMPLES['hide-tab'])).toEqual(answer)
  })
})

describe('return-tab', () => {
  it('gives back a tab the person took without asking about any card', async () => {
    const w = world()
    w.answers('giveBack', reach('returned'))
    expect(await w.call('return-tab', SAMPLES['return-tab'])).toEqual(DONE)
    expect(w.state.cards).toEqual([])
    expect(w.state.asked.map(each => each.args[2])).toEqual([null])
  })

  it('asks whether the card the holder names still waits, and gives back with that card and its answer', async () => {
    const w = world()
    w.answers('giveBack', reach({ ask: 'k' }), reach('returned'))
    expect(await w.call('return-tab', SAMPLES['return-tab'])).toEqual(DONE)
    expect(w.state.cards).toEqual(['k'])
    expect(w.state.asked.map(each => each.args[2])).toEqual([null, { token: 'k', waits: 'no' }])
  })

  it.each([
    ['the card still waits', 'yes', reach('card-waits' as const)],
    ['the runtime cannot tell', 'throws', reach('card-waits' as const)],
    ['a new card took the tab in between', 'no', reach({ ask: 'k2' })],
  ] as const)('keeps the tab with the person when %s', async (_name, waits, then) => {
    const w = world()
    w.state.waits = waits
    w.answers('giveBack', reach({ ask: 'k' }), then)
    expect(await w.call('return-tab', SAMPLES['return-tab'])).toEqual(conflict('card-waits'))
    expect(w.state.asked.at(-1)?.args[2]).toEqual({
      token: 'k',
      waits: waits === 'throws' ? 'unknown' : waits,
    })
  })

  it('answers not found for a tab not there, and not known when the second ask got no answer', async () => {
    const w = world()
    w.answers('giveBack', { kind: 'absent' }, reach('not-found'), reach({ ask: 'k' }), {
      kind: 'unknown',
    })
    expect(await w.call('return-tab', SAMPLES['return-tab'])).toEqual(NOT_FOUND)
    expect(await w.call('return-tab', SAMPLES['return-tab'])).toEqual(NOT_FOUND)
    expect(await w.call('return-tab', SAMPLES['return-tab'])).toEqual({ outcome: 'unknown' })
  })
})

describe('read-tab-picture', () => {
  it('gives the picture as bytes with its size and when it was taken', async () => {
    const w = world()
    w.answers('picture', reach({ info: cardTab, frame } as never))
    expect(await w.call('read-tab-picture', SAMPLES['read-tab-picture'])).toEqual({
      outcome: 'succeeded',
      body: {
        tab: {
          tab: 't2',
          url: 'http://site.test/2',
          title: '',
          holder: 'person',
          window: 'shown',
          why: 'card',
        },
        picture: { bytes: 'AQID', width: 4, height: 3, takenAt: '2026-12-18T00:00:00.000Z' },
      },
    })
  })

  it.each([
    [reach('not-found' as const), NOT_FOUND],
    [{ kind: 'absent' } as const, NOT_FOUND],
    [{ kind: 'unknown' } as const, { outcome: 'basis-unavailable' }],
    [
      reach({ info: agentTab, frame: { ...frame, takenAt: 'yesterday' } } as never),
      { outcome: 'basis-unavailable' },
    ],
  ])('answers %o as %o', async (reached, answer) => {
    const w = world()
    w.answers('picture', reached)
    expect(await w.call('read-tab-picture', SAMPLES['read-tab-picture'])).toEqual(answer)
  })
})

describe('a call of the browser that throws', () => {
  it.each([
    ['list-tabs', 'tabs', 'basis-unavailable'],
    ['read-tab-picture', 'picture', 'basis-unavailable'],
    ['show-tab', 'show', 'unknown'],
    ['hide-tab', 'hide', 'unknown'],
    ['return-tab', 'giveBack', 'unknown'],
  ] as const)(
    '%s answers %s: a read was not made, a commit may have been done',
    async (name, op, outcome) => {
      const w = world()
      w.answers(op, THROWS)
      expect(await w.call(name, SAMPLES[name])).toEqual({ outcome })
    },
  )

  it('return-tab answers not known when the ask with the card throws', async () => {
    const w = world()
    w.answers('giveBack', reach({ ask: 'k' }), THROWS)
    expect(await w.call('return-tab', SAMPLES['return-tab'])).toEqual({ outcome: 'unknown' })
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
