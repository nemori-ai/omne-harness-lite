import type { Principal } from '@omne-harness/access-cordis-contract'
import type { Answer, PersonWindow, Refusal } from '@omne-harness/computer-contract'
import {
  createComputerContribution,
  type DesktopPeople,
  type HandoffCards,
  type Reach,
  type WindowPlace,
  type WindowPlaces,
  type WindowSessions,
} from '@omne-harness/computer-access'
import { describe, expect, it } from 'vitest'

const PRINCIPAL = { who: 'mine' } as unknown as Principal
const window = (key: string, scope: string): PersonWindow => ({
  window: key,
  scope,
  app: { run: 'notes#1', name: 'Notes', locked: false },
  title: key,
  busy: false,
  hold: { holder: 'agent', locked: false },
})
const given = <T>(value: T): Reach<T> => ({ kind: 'answered', answer: { kind: 'given', value } })
const refused = (refusal: Refusal): Reach<never> => ({
  kind: 'answered',
  answer: { kind: 'refused', refusal } satisfies Answer<never>,
})
const throws = () => Promise.reject(new Error('down'))

type World = Readonly<{
  login?: 'denied' | 'basis-unavailable' | 'throws'
  people?: Partial<DesktopPeople> | null
  places?: () => Promise<WindowPlaces>
  opener?: WindowSessions['openerOf']
  card?: () => ReturnType<HandoffCards['answer']>
}>
function world({ login, people = {}, places, opener, card }: World = {}) {
  const asked: unknown[][] = []
  const noted =
    <T>(name: string, value: Reach<T>) =>
    async (_tenant: unknown, ...input: unknown[]) => {
      asked.push([name, ...input])
      return value
    }
  const desktop: Partial<DesktopPeople> = {
    take: noted('take', given(null)),
    use: noted('use', given('done')),
    lock: noted('lock', given(null)),
    unlock: noted('unlock', given(null)),
    giveBack: noted('giveBack', given(null)),
    replied: noted('replied', given(null)),
    returnAfterMs: async () => 60_000,
    subscribe: () => () => undefined,
    ...people,
  }
  const contribution = createComputerContribution({
    principals: {
      async actingFor() {
        if (login === 'throws') throw new Error('identity is down')
        return login === undefined ? { ok: PRINCIPAL } : { refused: login }
      },
    },
    people: () => (people === null ? undefined : (desktop as DesktopPeople)),
    sessions: () =>
      places === undefined && opener === undefined
        ? undefined
        : { placesOf: places ?? throws, openerOf: opener ?? throws },
    cards: () =>
      card && {
        async answer(...input) {
          asked.push(['card', ...input.slice(2)])
          return card()
        },
      },
  })
  type Operations = typeof contribution.operations
  const ask = (operation: keyof Operations, body: object): Promise<unknown> =>
    contribution.operations[operation](
      { principal: {} } as never,
      { tenant: 'mine', ...body } as never,
    )
  return { ask, asked, contribution }
}

const CHANGES = [
  ['take-window', { window: 'w' }, ['take', 'w', 60_000]],
  [
    'use-window',
    {
      window: 'w',
      by: 'tab',
      number: 3,
      inputs: [
        { act: 'key', key: 'Meta+Shift++' },
        { act: 'key', key: 'Backspace' },
        { act: 'key', key: 'A' },
        { act: 'paste', text: '你' },
        { act: 'wheel', at: { x: 1, y: 2 }, down: 5, left: 3 },
        { act: 'move', at: { x: 1, y: 2 } },
        { act: 'up', button: 'right', clicks: 2, at: { x: 1, y: 2 }, held: ['Alt', 'Control'] },
      ],
    },
    [
      'use',
      'w',
      {
        by: 'tab',
        number: 3,
        inputs: [
          { act: 'key', key: '+', held: ['cmd', 'shift'] },
          { act: 'key', key: 'delete', held: [] },
          { act: 'key', key: 'A', held: [] },
          { act: 'text', text: '你' },
          { act: 'wheel', x: 1, y: 2, dx: -3, dy: 5, held: [] },
          { act: 'move', x: 1, y: 2, held: [] },
          { act: 'up', button: 'right', clicks: 2, x: 1, y: 2, held: ['option', 'control'] },
        ],
      },
    ],
  ],
  ['lock-window', { window: 'w' }, ['lock', { window: 'w' }]],
  ['unlock-window', { window: 'w' }, ['unlock', { window: 'w' }]],
  ['lock-app', { app: 'notes#1' }, ['lock', { app: 'notes#1' }]],
  ['unlock-app', { app: 'notes#1' }, ['unlock', { app: 'notes#1' }]],
  ['return-window', { window: 'w', did: 'cannot' }, ['giveBack', 'w', 'cannot']],
] as const
const PORTS = {
  'use-window': 'use',
  'take-window': 'take',
  'lock-window': 'lock',
  'unlock-window': 'unlock',
  'lock-app': 'lock',
  'unlock-app': 'unlock',
  'return-window': 'giveBack',
} as const

describe.each(CHANGES)('%s', (operation, body, asks) => {
  it('is asked of whoever holds the desktop, and is done once that one says so', async () => {
    const { ask, asked } = world()
    expect(await ask(operation, body)).toEqual({ outcome: 'succeeded', body: {} })
    expect(asked).toEqual([asks])
  })

  it.each([
    ['the login may not act for the tenant', { login: 'denied' }, 'denied'],
    ['nobody can tell whether it may', { login: 'basis-unavailable' }, 'basis-unavailable'],
    ['the identity is down', { login: 'throws' }, 'basis-unavailable'],
    ['there is no desktop', { people: null }, 'basis-unavailable'],
  ] as const)('is not asked where %s', async (_case, given_, outcome) => {
    const { ask, asked } = world(given_)
    expect(await ask(operation, body)).toMatchObject({ outcome })
    expect(asked).toEqual([])
  })

  it.each([
    ['closed', async () => refused({ why: 'closed' }), { outcome: 'not-found' }],
    [
      'the desktop of another tenant',
      async () => refused({ why: 'away', because: 'another-tenant' }),
      { outcome: 'conflict', body: { reason: 'another-tenant' } },
    ],
    [
      'not written down',
      async () => refused({ why: 'busy', with: 'record' }),
      { outcome: 'basis-unavailable' },
    ],
    ['away', async () => ({ kind: 'unavailable' as const }), { outcome: 'basis-unavailable' }],
    ['unanswered', async () => ({ kind: 'unknown' as const }), { outcome: 'unknown' }],
    ['broken', throws, { outcome: 'unknown' }],
  ])('tells what it came to when it is %s', async (_case, answer, outcome) => {
    const { ask } = world({ people: { [PORTS[operation]]: answer } })
    expect(await ask(operation, body)).toMatchObject(outcome)
  })
})

it.each(['not-operating', 'not-taken'] as const)(
  'says of what was done in the picture of a window that it was %s',
  async reason => {
    const { ask } = world({ people: { use: async () => given(reason) } })
    const batch = { window: 'w', by: 'tab', number: 1, inputs: [{ act: 'text', text: 'a' }] }
    const answer = { outcome: 'conflict', body: { reason } }
    expect(await ask('use-window', batch)).toEqual(answer)
  },
)

it('counts a place in a picture that goes past its window from the window', async () => {
  const batches: unknown[] = []
  const use = async (_tenant: unknown, _window: unknown, batch: unknown) => {
    batches.push(batch)
    return given('done' as const)
  }
  const { ask } = world({ people: { use } })
  const past = { left: 1_000, top: 0, right: 500, bottom: 5_000 }
  const pressed = (x: number, y: number) => ({ act: 'move', at: { x, y }, past })
  const inputs = [pressed(0, 0), pressed(10_000, 10_000), { act: 'move', at: { x: 5, y: 6 } }]
  await ask('use-window', { window: 'w', by: 'tab', number: 1, inputs })
  const moved = { act: 'move', held: [] }
  expect(batches).toEqual([
    {
      by: 'tab',
      number: 1,
      inputs: [
        { ...moved, x: -1_000, y: 0 },
        { ...moved, x: 10_500, y: 15_000 },
        { ...moved, x: 5, y: 6 },
      ],
    },
  ])
})

describe('a window given back that a card waits for', () => {
  const people = { giveBack: async () => given({ token: 'call-7', did: 'done' as const }) }
  const back = { window: 'w', did: 'done' }

  it.each([
    ['answered', true],
    ['gone', false],
  ] as const)('answers that card, and says whether the call heard: %s', async (said, heard) => {
    const { ask, asked } = world({ people, card: async () => said })
    expect(await ask('return-window', back)).toMatchObject({ outcome: 'succeeded' })
    expect(asked).toEqual([
      ['card', 'call-7', 'done'],
      ['replied', { window: 'w', token: 'call-7', heard }],
    ])
  })

  it.each([
    [
      'waits still',
      async () => 'waits' as const,
      { outcome: 'conflict', body: { reason: 'card-waits' } },
    ],
    ['cannot be told', async () => 'unknown' as const, { outcome: 'unknown' }],
    ['cannot be asked', throws, { outcome: 'unknown' }],
    ['has nobody to answer it', undefined, { outcome: 'unknown' }],
  ])('is not said to be answered where the card %s', async (_case, card, outcome) => {
    const { ask, asked } = world({ people, ...(card && { card }) })
    expect(await ask('return-window', back)).toMatchObject(outcome)
    expect(asked.some(([name]) => name === 'replied')).toBe(false)
  })
})

describe('list-windows', () => {
  const people = {
    windows: async () =>
      given({
        locked: true,
        windows: [
          window('a', 's1'),
          window('b', 's2'),
          window('c', 's3'),
          window('d', 's4'),
          window('e', 's5'),
        ],
      }),
  }
  const places = async (): Promise<WindowPlaces> => ({
    kind: 'placed',
    of: new Map<string, WindowPlace | 'elsewhere' | 'unknown'>([
      ['s1', { session: 'S' }],
      ['s2', { session: 'child', title: '运费' }],
      ['s5', { session: 'untitled', title: null }],
      ['s3', 'elsewhere'],
      ['s4', 'unknown'],
    ]),
  })

  it('tells those of the session and of the ones it sent out, and how many could not be placed', async () => {
    const { ask } = world({ people, places })
    const { scope: _, ...a } = window('a', 's1')
    const { scope: __, ...b } = window('b', 's2')
    const { scope: ___, ...e } = window('e', 's5')
    expect(await ask('list-windows', { session: 'S' })).toEqual({
      outcome: 'succeeded',
      body: {
        locked: true,
        windows: [
          { ...a, session: 'S' },
          { ...b, session: 'child', agent: '运费' },
          { ...e, session: 'untitled' },
        ],
        unplaced: 1,
      },
    })
  })

  it.each([
    ['the session is not theirs', { places: async () => ({ kind: 'denied' }) as const }, 'denied'],
    ['the sessions cannot be read', { places: throws }, 'basis-unavailable'],
    ['there is nobody to place them', {}, 'basis-unavailable'],
    ['the desktop does not answer', { places, people: { windows: throws } }, 'basis-unavailable'],
    [
      'the desktop is another’s',
      {
        places,
        people: { windows: async () => refused({ why: 'away', because: 'another-tenant' }) },
      },
      'basis-unavailable',
    ],
    ['the login may not', { places, login: 'denied' }, 'denied'],
  ] as const)('is not told where %s', async (_case, more, outcome) => {
    const { ask } = world({ people, ...more } as World)
    expect(await ask('list-windows', { session: 'S' })).toMatchObject({ outcome })
  })
})

describe('read-window', () => {
  const people = { windows: async () => given({ locked: false, windows: [window('a', 's1')] }) }
  const opener = async (_tenant: unknown, scope: string) => (scope === 's1' ? 'S' : undefined)

  it('tells one window and the session that is at it, whichever that is', async () => {
    const { ask } = world({ people, opener })
    const { scope: _, ...a } = window('a', 's1')
    expect(await ask('read-window', { window: 'a' })).toEqual({
      outcome: 'succeeded',
      body: { ...a, session: 'S' },
    })
  })

  it.each([
    ['it is gone', { people, opener, window: 'b' }, 'not-found'],
    ['nobody knows whose it is', { people, opener: async () => undefined }, 'basis-unavailable'],
    ['the owners cannot be read', { people, opener: throws }, 'basis-unavailable'],
    ['the desktop does not answer', { people: { windows: throws }, opener }, 'basis-unavailable'],
    ['the login may not', { people, opener, login: 'denied' as const }, 'denied'],
  ])('is not told where %s', async (_case, { window: which = 'a', ...more }: any, outcome) => {
    expect(await world(more).ask('read-window', { window: which })).toMatchObject({ outcome })
  })
})

describe('observe-desktop', () => {
  const open = async (more: World) => {
    const { contribution } = world(more)
    const signal = new AbortController().signal
    return contribution.observations['observe-desktop'](
      { principal: {}, signal } as never,
      { tenant: 'mine' } as never,
    )
  }

  it('says at once and at each change that the windows are to be read again', async () => {
    let changed = () => {}
    const subscribe: DesktopPeople['subscribe'] = (_tenant, listener) => {
      changed = () => listener.changed()
      return () => undefined
    }
    const answer = await open({ people: { subscribe } })
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    const frames = answer.frames[Symbol.asyncIterator]()
    expect(await frames.next()).toEqual({ done: false, value: { kind: 'changed' } })
    const next = frames.next()
    changed()
    expect(await next).toEqual({ done: false, value: { kind: 'changed' } })
  })

  it('is not opened for one who may not, nor where there is no desktop', async () => {
    expect(await open({ login: 'denied' })).toMatchObject({ outcome: 'denied' })
    expect(await open({ people: null })).toMatchObject({ outcome: 'basis-unavailable' })
  })
})

describe('observe-window', () => {
  const past = { left: 1_000, top: 0, right: 500, bottom: 5_000 }
  const picture = (number: number, codec: string | null, goes: typeof past | null = null) =>
    ({
      kind: 'picture',
      picture: {
        number,
        codec,
        width: 80,
        height: 60,
        past: goes,
        bytes: new Uint8Array([number]),
      },
    }) as const
  const at = { tenant: 'mine', window: 'w', pixels: 800 }
  async function open(people: Partial<DesktopPeople> | null, login?: 'denied') {
    const left: number[] = []
    const control = new AbortController()
    const { contribution } = world({
      people: people && {
        watch: async () => given(7),
        unwatch: async (_tenant, watch) => (left.push(watch), given(null)),
        ...people,
      },
      ...(login && { login }),
    })
    const answer = await contribution.observations['observe-window'](
      { principal: {}, signal: control.signal } as never,
      at as never,
    )
    return { answer, left, control }
  }
  const framesOf = ({ answer }: Awaited<ReturnType<typeof open>>) => {
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    return answer.frames[Symbol.asyncIterator]() as AsyncGenerator<unknown, unknown>
  }

  it('tells what there is as it comes, and ends with the window', async () => {
    const parts = [
      given({
        sights: [
          { kind: 'held' as const, hold: { holder: 'agent' as const, locked: false } },
          picture(1, 'avc1'),
        ],
        over: null,
      }),
      given({ sights: [], over: null }),
      given({ sights: [picture(2, null, past)], over: 'closed' as const }),
    ]
    const it_ = await open({ sights: async () => parts.shift()! })
    const frames = framesOf(it_)
    const seen: unknown[] = []
    let end = await frames.next()
    for (; end.done !== true; end = await frames.next()) seen.push(end.value)
    const size = { width: 80, height: 60 }
    expect(seen).toEqual([
      { kind: 'held', hold: { holder: 'agent', locked: false } },
      { kind: 'picture', number: 1, codec: 'avc1', ...size, bytes: new Uint8Array([1]) },
      { kind: 'picture', number: 2, ...size, past, bytes: new Uint8Array([2]) },
    ])
    expect(end.value).toBe('closed')
    expect(it_.left).toEqual([7])
  })

  it.each([
    ['broke off', async () => given({ sights: [], over: 'broke' as const })],
    ['are not told any more', async () => ({ kind: 'unavailable' as const })],
    ['cannot be asked for', throws],
  ])('breaks, to be opened again, where the pictures %s', async (_case, sights) => {
    const it_ = await open({ sights })
    await expect(framesOf(it_).next()).rejects.toThrow()
    expect(it_.left).toEqual([7])
  })

  it('takes nothing more once whoever watched is gone, also while it waits', async () => {
    const it_ = await open({ sights: () => new Promise(() => undefined) })
    void framesOf(it_).next()
    it_.control.abort()
    expect(it_.left).toEqual([7])
  })

  it('ends at once for a window that is gone, and is not opened for one who may not', async () => {
    const gone = await open({ watch: async () => refused({ why: 'closed' }) })
    expect(await framesOf(gone).next()).toEqual({ done: true, value: 'closed' })
    expect((await open({}, 'denied')).answer).toMatchObject({ outcome: 'denied' })
    expect((await open(null)).answer).toMatchObject({ outcome: 'basis-unavailable' })
    expect((await open({ watch: throws })).answer).toMatchObject({ outcome: 'basis-unavailable' })
  })
})

describe('the ways that are off', () => {
  const app = { key: 'key.notes', name: 'Notes' }
  const waysOff = async () =>
    given([
      { way: 'native pick', app },
      { way: 'page click', app: null },
    ])

  it('are told each with its application, or as off everywhere', async () => {
    const { ask } = world({ people: { waysOff } })
    expect(await ask('list-ways-off', {})).toEqual({
      outcome: 'succeeded',
      body: { ways: [{ way: 'native pick', app }, { way: 'page click' }] },
    })
    const closed = world({ people: { waysOff: async () => refused({ why: 'closed' }) } })
    expect(await closed.ask('list-ways-off', {})).toEqual({ outcome: 'basis-unavailable' })
    const denied = world({ login: 'denied', people: { waysOff } })
    expect(await denied.ask('list-ways-off', {})).toEqual({ outcome: 'denied' })
  })

  it('are opened again in one application or everywhere, and nobody says so who does not know it', async () => {
    const asked: unknown[] = []
    const reopen = async (_tenant: unknown, ...of: unknown[]) => (asked.push(of), given(null))
    const { ask } = world({ people: { reopen } })
    const done = { outcome: 'succeeded', body: {} }
    expect(await ask('reopen-way', { way: 'native pick', app: app.key })).toEqual(done)
    expect(await ask('reopen-way', { way: 'page click' })).toEqual(done)
    expect(asked).toEqual([
      ['native pick', app.key],
      ['page click', null],
    ])
    const body = { way: 'page click' }
    const lost = world({ people: { reopen: throws } })
    expect(await lost.ask('reopen-way', body)).toEqual({ outcome: 'unknown' })
    const closed = world({ people: { reopen: async () => refused({ why: 'closed' }) } })
    expect(await closed.ask('reopen-way', body)).toEqual({ outcome: 'basis-unavailable' })
    expect(await world({ login: 'denied' }).ask('reopen-way', body)).toEqual({ outcome: 'denied' })
  })
})
