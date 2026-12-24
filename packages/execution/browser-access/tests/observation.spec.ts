import { describe, expect, it } from 'vitest'
import type { TabSight } from '@omne-harness/browser'
import { frameWire, OTHER, world } from './fixtures/world.ts'

type Frames = AsyncGenerator<unknown, unknown>

async function settled<T>(taking: Promise<T>) {
  const waiting = new Promise<'waiting'>(resolve => setTimeout(() => resolve('waiting'), 20))
  return Promise.race([taking, waiting])
}

describe('observe-browser', () => {
  it.each([
    ['denied', 'denied'],
    ['basis-unavailable', 'basis-unavailable'],
    ['throws', 'basis-unavailable'],
  ] as const)('a login answered %s does not subscribe', async (login, outcome) => {
    const w = world()
    w.state.login = login
    expect(await w.observe()).toEqual({ outcome })
    expect(w.state.listeners).toEqual([])
  })

  it('without changes to hear, the basis is unavailable', async () => {
    const w = world()
    w.state.feed = false
    expect(await w.observe()).toEqual({ outcome: 'basis-unavailable' })
  })

  it('frames once on opening, then once per run of changes of that tenant, and lets go when the call ends', async () => {
    const w = world()
    const answer = await w.observe(OTHER)
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    const frames = answer.frames as Frames
    expect(w.state.listeners.map(each => each.tenant)).toEqual(w.state.logins)
    expect(w.state.logins).toHaveLength(1)
    expect(await settled(frames.next())).toEqual({ done: false, value: { kind: 'changed' } })
    const pending = frames.next()
    expect(await settled(pending)).toBe('waiting')
    w.state.listeners[0]?.changed()
    w.state.listeners[0]?.changed()
    expect(await settled(pending)).toEqual({ done: false, value: { kind: 'changed' } })
    const last = frames.next()
    expect(await settled(last)).toBe('waiting')
    w.controller.abort()
    expect(await last).toMatchObject({ done: true })
    expect(w.state.listeners).toEqual([])
  })
})

describe('observe-tab', () => {
  const place = { x: -3.4, y: 10.6, width: 20, height: 5 }
  const SEEN: readonly (readonly [TabSight, unknown])[] = [
    [
      {
        kind: 'held',
        hold: { holder: 'person', locked: false, operating: true, why: 'card', token: 'secret' },
      },
      { kind: 'held', hold: { holder: 'person', locked: false, operating: true, why: 'card' } },
    ],
    [
      {
        kind: 'face',
        face: {
          url: 'https://s.test/',
          title: 'S',
          loading: true,
          back: false,
          forward: false,
          width: 900.4,
          height: 600,
        },
      },
      {
        kind: 'face',
        url: 'https://s.test/',
        title: 'S',
        loading: true,
        back: false,
        forward: false,
        width: 900,
        height: 600,
      },
    ],
    [
      { kind: 'agent', pressed: true, fx: 0.12345, fy: 1 },
      { kind: 'agent', pressed: true, at: { x: 1235, y: 10_000 } },
    ],
    [
      { kind: 'caret', place },
      { kind: 'caret', place: { x: 0, y: 11, width: 20, height: 5 } },
    ],
    [{ kind: 'caret', place: null }, { kind: 'caret' }],
    [
      { kind: 'asked', ask: 1, question: { kind: 'option', place, options: [], chosen: -1 } },
      {
        kind: 'asked',
        ask: 1,
        question: { kind: 'option', place: { x: 0, y: 11, width: 20, height: 5 }, options: [] },
      },
    ],
    [
      { kind: 'saved', path: '/Users/someone/Downloads/a.pdf', whole: true },
      { kind: 'saved', name: 'a.pdf', whole: true },
    ],
    [
      {
        kind: 'picture',
        picture: { number: 1, codec: null, width: 2, height: 2, bytes: new Uint8Array([104, 105]) },
      },
      { kind: 'picture', number: 1, width: 2, height: 2, bytes: 'aGk=' },
    ],
  ]

  it('frames what there is to see in its order, without the token of a card or a path of the machine, and lets go with the call', async () => {
    const w = world()
    w.state.sights = SEEN.map(([sight]) => sight)
    const answer = await w.watch()
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    expect(answer.paced).toBe(true)
    expect(answer.restsOnNothing?.({ kind: 'caret' })).toBe(true)
    expect(w.state.watched).toMatchObject([
      { tab: 't1', room: { width: 900, height: 600, pixels: 1800 } },
    ])
    const frames = answer.frames as Frames
    for (const [, framed] of SEEN) expect(frameWire((await frames.next()).value)).toEqual(framed)
    const last = frames.next()
    w.controller.abort()
    expect(await last).toEqual({ done: true, value: 'closed' })
    expect(w.state.let).toBe(1)
  })

  it('ends at once for a tab that is not here', async () => {
    const answer = await world().watch({ tab: 'gone' })
    if (answer.outcome !== 'succeeded') throw new Error(answer.outcome)
    expect(await (answer.frames as Frames).next()).toEqual({ done: true, value: 'closed' })
  })

  it.each([
    ['denied', 'denied'],
    ['basis-unavailable', 'basis-unavailable'],
    ['throws', 'basis-unavailable'],
  ] as const)('shows nothing to a login answered %s', async (login, outcome) => {
    const w = world()
    w.state.login = login
    w.state.sights = []
    expect(await w.watch({ tenant: OTHER })).toEqual({ outcome })
    expect(w.state.watched).toEqual([])
  })

  it('without a browser to watch, the basis is unavailable', async () => {
    const w = world()
    w.state.feed = false
    expect(await w.watch()).toEqual({ outcome: 'basis-unavailable' })
  })
})
