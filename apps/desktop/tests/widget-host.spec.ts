import { describe, expect, it } from 'vitest'
import {
  DESK_TOKEN_HEADER,
  deskHost,
  type Saved,
  type WidgetWindow,
} from '../src/main/widget-host.ts'
import type { Display, Rect } from '../src/main/widget-motion.ts'
import type { TrayState } from '../src/main/widget-tray.ts'

const SCREEN: Display = { id: 1, workArea: { x: 0, y: 25, width: 1440, height: 875 } }
const CLOCK = {
  key: 'clock.face',
  title: '番茄钟',
  width: 220,
  height: 150,
  edge: 'right' as const,
}

function world(saved: Saved = {}, taken: readonly string[] = []) {
  let kept = saved
  const registered = new Map<string, () => void>()
  const warned: string[] = []
  const trays: TrayState[] = []
  const clock = { now: 0 }
  const host = deskHost({
    token: 'secret',
    screens: {
      all: () => [SCREEN],
      primary: () => SCREEN,
      nearest: () => SCREEN,
      cursor: () => ({ x: 700, y: 400 }),
    },
    timer: { now: () => clock.now, after: () => () => undefined },
    reducedMotion: () => true,
    shortcuts: {
      register: (accelerator, pressed) => {
        if (taken.includes(accelerator)) return false
        registered.set(accelerator, pressed)
        return true
      },
      unregister: accelerator => void registered.delete(accelerator),
    },
    warn: (_fields, text) => void warned.push(text),
    tray: state => void trays.push(state),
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
      place: (bounds: Rect) => void window.placed.push(bounds),
      show: () => void (window.shown += 1),
      close: () => void (window.closed = true),
      gone: () => window.closed,
    }
    return window
  }
  return { host, post, lines, fake, kept: () => kept, registered, warned, trays, clock }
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
    const t = world({ alice: { 'clock.face': { closed: true }, 'todo.list': { rx: 0.3 } } })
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

  it('give a new version of an open widget to the same window, sized where it stands (UR-0654)', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    await t.post('open', CLOCK)
    const window = t.fake()
    t.host.created('clock.face', window)
    expect((await t.post('open', { ...CLOCK, title: '番茄钟二', height: 170 }))?.status).toBe(200)
    expect(window.closed).toBe(false)
    expect(window.shown).toBe(1)
    expect(window.placed).toEqual([
      { x: 1220, y: 37, width: 220, height: 150 },
      { x: 1220, y: 37, width: 220, height: 170 },
    ])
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
    expect(t.kept()).toEqual({
      alice: { 'clock.face': { closed: true, display: 1, rx: 1, ry: 12 / 725, edge: 'right' } },
    })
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

  it('register the keys of the system layer, tell a press and a refusal on the lease, and take them off', async () => {
    const t = world({}, ['Control+Alt+Space'])
    const response = await t.post('lease', { owner: 'alice' })
    const reader = response!.body!.getReader()
    const decoder = new TextDecoder()
    const read = async () => JSON.parse(decoder.decode((await reader.read()).value)) as object
    expect(await read()).toEqual({ kind: 'started', closed: [] })
    const bindings = [
      { action: 'desk.summon', chord: 'Ctrl+Alt+Space' },
      { action: 'desk.other', chord: 'Mod+Shift+K' },
    ]
    expect((await t.post('keys', { bindings }))?.status).toBe(200)
    expect([...t.registered.keys()]).toEqual(['CommandOrControl+Shift+K'])
    expect(t.trays.at(-1)?.refused).toEqual(['Ctrl+Alt+Space'])
    expect(t.warned).toEqual(['desk widgets: a global key was not registered'])
    expect(await read()).toEqual({ kind: 'refused', chord: 'Ctrl+Alt+Space' })
    t.registered.get('CommandOrControl+Shift+K')?.()
    expect(await read()).toEqual({ kind: 'pressed', action: 'desk.other' })
    await t.post('keys', { bindings: [{ action: 'desk.other', chord: 'Alt+F2' }] })
    expect([...t.registered.keys()]).toEqual(['Alt+F2'])
    t.host.hostGone()
    expect(t.registered.size).toBe(0)
  })

  it('refuse keys before a lease and keys it cannot read', async () => {
    const t = world()
    const one = { bindings: [{ action: 'desk.summon', chord: 'Ctrl+Alt+Space' }] }
    expect((await t.post('keys', one))?.status).toBe(400)
    await t.post('lease', { owner: 'alice' })
    expect((await t.post('keys', { bindings: [{ action: 'x', chord: '' }] }))?.status).toBe(400)
    expect((await t.post('keys', { bindings: 'Ctrl+Alt+Space' }))?.status).toBe(400)
    expect(t.registered.size).toBe(0)
  })

  it('show what the host page reports in the menu bar, and only the two last rows once the owner goes', async () => {
    const t = world()
    expect((await t.post('tray', { title: 'x', rows: [] }))?.status).toBe(400)
    await t.post('lease', { owner: 'alice' })
    const rows = [{ key: 'clock.face', title: '番茄钟', open: true }]
    expect((await t.post('tray', { title: '专注 25:00', rows }))?.status).toBe(200)
    expect(t.trays.at(-1)).toEqual({ title: '专注 25:00', rows, refused: [] })
    expect((await t.post('tray', { title: 1, rows }))?.status).toBe(400)
    t.host.hostGone()
    expect(t.trays.at(-1)).toEqual({ title: '', rows: [], refused: [] })
  })

  it('tell the host page a widget picked in the menu', async () => {
    const t = world()
    const reader = (await t.post('lease', { owner: 'alice' }))!.body!.getReader()
    await reader.read()
    t.host.toggle('clock.face')
    const line = new TextDecoder().decode((await reader.read()).value)
    expect(JSON.parse(line)).toEqual({ kind: 'toggle', key: 'clock.face' })
  })

  it('hand a lift and a drop of the title bar to the main process, which keeps where it landed', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    await t.post('open', CLOCK)
    t.host.created('clock.face', t.fake())
    expect((await t.post('grip', { key: 'clock.face', phase: 'lift' }))?.status).toBe(400)
    expect((await t.post('grip', { key: 1, phase: 'grip' }))?.status).toBe(400)
    expect((await t.post('grip', { key: 'clock.face', phase: 'grip' }))?.status).toBe(200)
    t.clock.now = 100
    expect((await t.post('grip', { key: 'clock.face', phase: 'drop' }))?.status).toBe(200)
    expect(t.kept()['alice']?.['clock.face']).toMatchObject({ display: 1, edge: 'right' })
  })

  it('summon a docked widget, and let go of it again: the cursor is not in it, so it tucks', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    await t.post('open', CLOCK)
    const window = t.fake()
    t.host.created('clock.face', window)
    expect((await t.post('summon', {}))?.status).toBe(200)
    expect(window.placed.at(-1)?.width).toBe(220)
    await t.post('summon', {})
    expect(window.placed.at(-1)).toEqual({ x: 1430, y: 37, width: 10, height: 150 })
  })

  it('place every widget again when the screens change, and keep the place', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    await t.post('open', CLOCK)
    const window = t.fake()
    t.host.created('clock.face', window)
    t.host.displaysChanged()
    expect(window.placed).toHaveLength(2)
    expect(t.kept()['alice']?.['clock.face']).toMatchObject({ display: 1, edge: 'right' })
  })

  it('refuse a widget whose size or title it cannot read', async () => {
    const t = world()
    await t.post('lease', { owner: 'alice' })
    for (const wrong of [{ title: 3 }, { width: '220' }, { height: null }, { key: 7 }])
      expect((await t.post('open', { ...CLOCK, ...wrong }))?.status).toBe(400)
  })
})
