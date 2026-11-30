import { describe, expect, it } from 'vitest'
import {
  DESK_TOKEN_HEADER,
  deskHost,
  placeOf,
  type Rect,
  type Saved,
  type WidgetWindow,
} from '../src/main/widget-host.ts'

const AREA: Rect = { x: 0, y: 25, width: 1440, height: 875 }
const CLOCK = {
  key: 'clock.face',
  title: '番茄钟',
  width: 220,
  height: 150,
  edge: 'right' as const,
}

function world(saved: Saved = {}) {
  let kept = saved
  const host = deskHost({
    token: 'secret',
    workArea: () => AREA,
    read: () => kept,
    write: next => {
      kept = next
    },
  })
  const post = (path: string, body?: object, token = 'secret') =>
    host.route(
      new Request(`omne-app://app/device/desk/${path}`, {
        method: 'POST',
        headers: { [DESK_TOKEN_HEADER]: token, 'content-type': 'application/json' },
        body: body === undefined ? null : JSON.stringify(body),
      }),
    )
  const lines = async (response: Response | undefined) => {
    const reader = response?.body?.getReader()
    const read = await reader?.read()
    return new TextDecoder()
      .decode(read?.value)
      .split('\n')
      .filter(Boolean)
      .map(line => JSON.parse(line) as object)
  }
  const fake = (): WidgetWindow & { placed: Rect[]; shown: number; closed: boolean } => {
    const window = {
      placed: [] as Rect[],
      shown: 0,
      closed: false,
      bounds: () => window.placed.at(-1) ?? { x: 0, y: 0, width: 0, height: 0 },
      place: (bounds: Rect) => void window.placed.push(bounds),
      show: () => void (window.shown += 1),
      close: () => void (window.closed = true),
      gone: () => window.closed,
    }
    return window
  }
  return { host, post, lines, fake, kept: () => kept }
}

describe('the desk routes', () => {
  it('answer 404 without the token, and leave every other path to other routes', async () => {
    const t = world()
    expect((await t.post('lease', { owner: 'alice' }, 'guess'))?.status).toBe(404)
    expect(
      t.host.route(new Request('omne-app://app/device/figure/lease', { method: 'POST' })),
    ).toBe(undefined)
    const get = t.host.route(
      new Request('omne-app://app/device/desk/lease', {
        headers: { [DESK_TOKEN_HEADER]: 'secret' },
      }),
    )
    expect((await get)?.status).toBe(404)
  })

  it('start a lease with the widgets this device keeps closed for that owner', async () => {
    const t = world({ alice: { 'clock.face': { closed: true }, 'todo.list': { x: 3 } } })
    expect(await t.lines(await t.post('lease', { owner: 'alice' }))).toEqual([
      { kind: 'started', closed: ['clock.face'] },
    ])
  })

  it('admit only a window the page asked for, once, and place it flush to its edge', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    expect(t.host.admit('clock.face')).toBeUndefined()
    expect((await t.post('open', CLOCK))?.status).toBe(200)
    expect(t.host.admit('clock.face')).toEqual(CLOCK)
    const window = t.fake()
    t.host.created('clock.face', window)
    expect(window.placed).toEqual([{ x: 1220, y: 37, width: 220, height: 150 }])
    expect(window.shown).toBe(1)
    expect(t.host.admit('clock.face')).toBeUndefined()
  })

  it('refuse to open before a lease names the owner, and refuse a widget it cannot read', async () => {
    const t = world()
    expect((await t.post('open', CLOCK))?.status).toBe(400)
    await t.post('lease', { owner: 'alice' })
    expect((await t.post('open', { ...CLOCK, edge: 'top' }))?.status).toBe(400)
    expect((await t.post('open', { ...CLOCK, key: '' }))?.status).toBe(400)
  })

  it('let the host page open only a blank window it asked for', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    expect(t.host.mayOpen('about:blank', 'clock.face')).toBe(false)
    await t.post('open', CLOCK)
    expect(t.host.mayOpen('https://example.com/', 'clock.face')).toBe(false)
    expect(t.host.mayOpen('omne-app://app/widget.html', 'clock.face')).toBe(false)
    expect(t.host.mayOpen('about:blank', 'todo.list')).toBe(false)
    expect(t.host.mayOpen('about:blank', 'clock.face')).toBe(true)
  })

  it('close a window a page did not ask for', () => {
    const t = world()
    const window = t.fake()
    t.host.created('clock.face', window)
    expect(window.closed).toBe(true)
  })

  it('keep a widget closed on this device when a person closes it, and where it was', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    await t.post('open', CLOCK)
    const window = t.fake()
    t.host.created('clock.face', window)
    await t.post('close', { key: 'clock.face', by: 'person' })
    expect(window.closed).toBe(true)
    expect(t.kept()).toEqual({ alice: { 'clock.face': { closed: true, x: 1220, y: 37 } } })
    await t.post('open', CLOCK)
    expect(t.kept()['alice']?.['clock.face']?.closed).toBe(false)
  })

  it('do not keep a widget closed when it goes away without a person closing it', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    await t.post('open', CLOCK)
    t.host.created('clock.face', t.fake())
    await t.post('close', { key: 'clock.face', by: 'gone' })
    expect(t.kept()['alice']?.['clock.face']?.closed).toBe(false)
  })

  it('close every window when the owner changes or the host page goes, and keep what is kept', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    await t.post('open', CLOCK)
    const window = t.fake()
    t.host.created('clock.face', window)
    await t.post('lease', { owner: 'bob' })
    expect(window.closed).toBe(true)
    expect(t.host.admit('clock.face')).toBeUndefined()
    await t.post('open', CLOCK)
    const next = t.fake()
    t.host.created('clock.face', next)
    t.host.hostGone()
    expect(next.closed).toBe(true)
    expect(Object.keys(t.kept())).toEqual(['alice', 'bob'])
  })
})

describe('where a widget goes', () => {
  it('goes where it was kept, held inside the work area', () => {
    expect(placeOf(CLOCK, { x: 5000, y: -40, edge: null }, AREA)).toEqual({
      x: 1220,
      y: 25,
      width: 220,
      height: 150,
    })
    expect(placeOf(CLOCK, { x: 300, y: 400, edge: null }, AREA)).toEqual({
      x: 300,
      y: 400,
      width: 220,
      height: 150,
    })
  })

  it('goes flush to the kept edge, or to its own edge when nothing is kept', () => {
    expect(placeOf(CLOCK, { y: 100, edge: 'left' }, AREA).x).toBe(0)
    expect(placeOf({ ...CLOCK, edge: 'left' }, undefined, AREA).x).toBe(0)
    expect(placeOf(CLOCK, undefined, AREA).x).toBe(1220)
  })
})
