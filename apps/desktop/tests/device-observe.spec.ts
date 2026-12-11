import { describe, expect, it } from 'vitest'
import type { ScreenWindow, WindowBackend, WindowCapture } from '@omne-harness/screen'
import {
  deviceObserve,
  pointerIn,
  TRACK_EVERY_MS,
  type Mark,
  type ObserveDeps,
  type Target,
} from '../src/main/device-observe.ts'

const ORIGIN = 'omne-app://app'
const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3])

const windowOf = (over: Partial<ScreenWindow> = {}): ScreenWindow => ({
  id: 'w1',
  pid: 42,
  app: 'Editor',
  title: 'notes.txt',
  bounds: { x: 100, y: 100, width: 400, height: 200 },
  ...over,
})

function world(over: Partial<ObserveDeps> = {}) {
  const marks: {
    target: Target
    bounds: unknown
    looks: string[]
    follows: unknown[]
    points: { at: Readonly<{ x: number; y: number }>; words: string }[]
    covering: unknown
    down: boolean
    up: () => void
  }[] = []
  let minted = 0
  const picks: ((target: Target | undefined, more?: boolean) => void)[] = []
  const cancelled: number[] = []
  const ticks: (() => void)[] = []
  const tracks: (() => void)[] = []
  let listed: readonly ScreenWindow[] = [windowOf()]
  let shot: WindowCapture | 'throw' = {
    png: PNG,
    width: 800,
    height: 400,
    scale: 2,
    bounds: { x: 100, y: 100, width: 400, height: 200 },
  }
  let permission: 'granted' | 'denied' = 'granted'
  let shots = 0
  let held: Promise<void> | undefined
  let at = { x: 300, y: 200 }
  let clock = 1000
  const windows: WindowBackend = {
    name: 'fake',
    verification: 'contract-suite',
    list: async () => listed,
    capture: async () => {
      shots += 1
      await held
      if (shot === 'throw') throw new Error('capture blew up')
      return shot
    },
  }
  const device = deviceObserve({
    permission: () => permission,
    windows: async () => windows,
    pick: (_why, chosen) => {
      picks.push((target, more = false) => chosen(target, more))
      const at = picks.length - 1
      return () => cancelled.push(at)
    },
    mark: (target, bounds, covering) => {
      let settle = () => {}
      const mark: Mark = {
        up: () => new Promise<void>(done => (settle = done)),
        look: look => void marks[marks.length - 1]?.looks.push(look),
        follow: (bounds, covering) =>
          void marks[marks.length - 1]?.follows.push(
            covering.length === 0 ? bounds : { bounds, covering },
          ),
        point: (at, words) => void marks[marks.length - 1]?.points.push({ at, words }),
        down: () => void (marks[marks.length - 1]!.down = true),
      }
      marks.push({
        target,
        bounds,
        looks: [],
        follows: [],
        points: [],
        down: false,
        up: () => settle(),
        covering,
      })
      return mark
    },
    cursor: () => at,
    token: () => `token-${String((minted += 1))}`,
    ownPid: 7,
    now: () => (clock += 10),
    every: (ms, tick) => {
      const kept = ms === TRACK_EVERY_MS ? tracks : ticks
      kept.push(tick)
      return () => void kept.splice(kept.indexOf(tick), 1)
    },
    ...over,
  })
  const plain = async (path: string, init?: RequestInit) => {
    const answer = await device.route(new Request(`${ORIGIN}${path}`, init))
    if (answer === undefined) throw new Error(`no route: ${path}`)
    return answer
  }
  // One borrower, as the host makes one port for each plugin. A path that already names a token keeps it: that
  // is how a test speaks as somebody else.
  let one: Promise<string> | undefined
  const borrower = async (): Promise<string> => {
    one ??= plain('/device/observe/token', { method: 'POST' })
      .then(answer => answer.json() as Promise<Readonly<{ token: string }>>)
      .then(told => told.token)
    return one
  }
  const call = async (path: string, init?: RequestInit) => {
    if (path.includes('as=') || path.startsWith('/device/observe/token')) return plain(path, init)
    const as = encodeURIComponent(await borrower())
    return plain(`${path}${path.includes('?') ? '&' : '?'}as=${as}`, init)
  }
  const read = async (path: string, init?: RequestInit) => {
    const answer = await call(path, init)
    return { status: answer.status, body: (await answer.json()) as Record<string, unknown> }
  }
  return {
    device,
    marks,
    picks,
    cancelled,
    ticks,
    tracks,
    call,
    read,
    borrower,
    plain,
    acts: (lend = 'lend-1') => ({
      pause: () => device.person(lend, 'pause'),
      resume: () => device.person(lend, 'resume'),
      takeBack: () => device.person(lend, 'take-back'),
    }),
    shots: () => shots,
    /** Shots from now on stay out until the function this gives is called. */
    holdShots: () => {
      let release = () => {}
      held = new Promise<void>(done => (release = done))
      return () => {
        held = undefined
        release()
      }
    },
    see: (windows: readonly ScreenWindow[]) => void (listed = windows),
    shoots: (answer: typeof shot) => void (shot = answer),
    permits: (answer: 'granted' | 'denied') => void (permission = answer),
    points: (where: { x: number; y: number }) => void (at = where),
  }
}

const ask = { method: 'POST', body: JSON.stringify({ why: '看看这个窗口' }) }

/** Lets everything already under way run: the route answers the page on its own microtasks. */
const flush = async () => {
  for (let turn = 0; turn < 20; turn += 1) await Promise.resolve()
}

/** Asks to watch, answers the lend; the person has not picked yet. */
async function asking(t: ReturnType<typeof world>) {
  const { body } = await t.read('/device/observe/watch', ask)
  return String(body['lend'])
}

/** Asks, picks the one window there is, and lets the mark come up. */
async function watching(t: ReturnType<typeof world>) {
  const lend = await asking(t)
  t.picks[0]!({ id: 'w1', app: 'Editor', title: 'notes.txt' })
  await flush()
  t.marks[0]!.up()
  await flush()
  return lend
}

describe('asking to watch', () => {
  it('builds one lend and opens the host picker with the reason the page wrote', async () => {
    const t = world()
    const lend = await asking(t)
    expect(lend).toBe('lend-1')
    expect(t.picks).toHaveLength(1)
    expect(t.marks).toHaveLength(0)
  })

  it('without the system permission there is no lend and no picker', async () => {
    const t = world()
    t.permits('denied')
    const { body } = await t.read('/device/observe/watch', ask)
    expect(body).toEqual({ kind: 'cannot', why: 'no-permission' })
    expect(t.picks).toHaveLength(0)
  })

  it('the person cancelling the picker ends that lend', async () => {
    const t = world()
    const lend = await asking(t)
    t.picks[0]!(undefined)
    const { body } = await t.read(`/device/observe/frame?lend=${lend}`)
    expect(body).toEqual({ kind: 'ended', why: 'person-did-not-pick' })
  })

  it('the page may hold two lends at once, each with its own picker', async () => {
    const t = world()
    expect(await asking(t)).toBe('lend-1')
    expect(await asking(t)).toBe('lend-2')
    expect(t.picks).toHaveLength(2)
  })
})

describe('the mark comes first', () => {
  it('no shot is taken while the mark is still coming up; the first frame waits for it', async () => {
    const t = world()
    const lend = await asking(t)
    t.picks[0]!({ id: 'w1', app: 'Editor', title: 'notes.txt' })
    await flush()
    expect(t.marks).toHaveLength(1)
    expect(t.marks[0]?.bounds).toEqual({ x: 100, y: 100, width: 400, height: 200 })
    let came: Response | undefined
    const asked = t.call(`/device/observe/frame?lend=${lend}`).then(answer => (came = answer))
    await flush()
    expect(t.shots()).toBe(0)
    expect(came).toBeUndefined()
    t.marks[0]!.up()
    await asked
    expect(t.shots()).toBe(1)
    expect(came?.status).toBe(200)
  })

  it('once the mark is up, a frame carries the picture, its size, when it was taken and where the pointer was', async () => {
    const t = world()
    const lend = await watching(t)
    t.ticks[0]!()
    const answer = await t.call(`/device/observe/frame?lend=${lend}`)
    expect(answer.status).toBe(200)
    expect(answer.headers.get('content-type')).toBe('image/png')
    expect(answer.headers.get('x-omne-pixels')).toBe('800,400')
    expect(answer.headers.get('x-omne-scale')).toBe('2')
    expect(answer.headers.get('x-omne-bounds')).toBe('100,100,400,200')
    expect(Number(answer.headers.get('x-omne-taken-at'))).toBeGreaterThan(0)
    expect(JSON.parse(answer.headers.get('x-omne-pointer') ?? '[]')).toEqual([
      { at: expect.any(Number), x: 0.5, y: 0.5 },
    ])
    expect(new Uint8Array(await answer.arrayBuffer())).toEqual(PNG)
  })

  it('the mark follows the target and wears the look of the state', async () => {
    const t = world()
    const lend = await watching(t)
    await t.call(`/device/observe/frame?lend=${lend}`)
    expect(t.marks[0]?.follows).toEqual([{ x: 100, y: 100, width: 400, height: 200 }])
    expect(t.marks[0]?.looks.at(-1)).toBe('watching')
    await t.read(`/device/observe/pause?lend=${lend}`, { method: 'POST' })
    expect(t.marks[0]?.looks.at(-1)).toBe('paused')
  })
})

describe('what the page is told when it cannot have a frame', () => {
  it('a lend that is not here, or has ended, says so', async () => {
    const t = world()
    expect((await t.read('/device/observe/frame?lend=nobody')).body).toEqual({
      kind: 'no-such-lend',
    })
    const lend = await watching(t)
    await t.read(`/device/observe/release?lend=${lend}`, { method: 'POST' })
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'ended',
      why: 'page-let-go',
    })
  })

  it('a shot that could not be taken is told with its reason, and the lend watches on', async () => {
    const t = world()
    const lend = await watching(t)
    t.shoots('throw')
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'cannot-take-this-one',
      why: 'the-shot-failed',
    })
    t.shoots({
      png: PNG,
      width: 800,
      height: 400,
      scale: 2,
      bounds: { x: 100, y: 100, width: 400, height: 200 },
    })
    expect((await t.call(`/device/observe/frame?lend=${lend}`)).status).toBe(200)
  })

  it('the window going ends the lend and takes the mark down', async () => {
    const t = world()
    const lend = await watching(t)
    t.see([])
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'ended',
      why: 'target-gone',
    })
    expect(t.marks[0]?.down).toBe(true)
  })

  it('the backend saying it is not authorised ends every lend of this page', async () => {
    const t = world()
    const lend = await watching(t)
    t.shoots('not-authorized')
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'ended',
      why: 'no-permission',
    })
  })

  it('the permission being taken back between frames ends the lend before any shot is taken', async () => {
    const t = world()
    const lend = await watching(t)
    t.permits('denied')
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'ended',
      why: 'no-permission',
    })
  })

  it('the page going ends every lend it held', async () => {
    const t = world()
    const lend = await watching(t)
    t.device.pageGone()
    expect(t.marks[0]?.down).toBe(true)
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'no-such-lend',
    })
  })
})

describe('the person and the page each pause', () => {
  it('what the person paused the page cannot go on with; what the page paused it can', async () => {
    const t = world()
    const lend = await watching(t)
    t.acts().pause()
    expect((await t.read(`/device/observe/resume?lend=${lend}`, { method: 'POST' })).body).toEqual({
      kind: 'cannot',
      why: 'the-person-paused-it',
    })
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({ kind: 'paused' })
    t.acts().resume()
    expect((await t.call(`/device/observe/frame?lend=${lend}`)).status).toBe(200)
    await t.read(`/device/observe/pause?lend=${lend}`, { method: 'POST' })
    expect((await t.read(`/device/observe/resume?lend=${lend}`, { method: 'POST' })).body).toEqual({
      kind: 'watching',
    })
  })

  it('the person taking it back ends it, and the page hears the reason', async () => {
    const t = world()
    const lend = await watching(t)
    t.acts().takeBack()
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'ended',
      why: 'person-took-back',
    })
    expect(t.marks[0]?.down).toBe(true)
  })

  it('a frame being taken when the person pauses is answered as paused, and the next ask after they go on is served', async () => {
    const t = world()
    const lend = await watching(t)
    const release = t.holdShots()
    const asked = t.read(`/device/observe/frame?lend=${lend}`)
    await flush()
    t.acts().pause()
    expect((await asked).body).toEqual({ kind: 'paused' })
    release()
    await flush()
    t.acts().resume()
    const next = await t.call(`/device/observe/frame?lend=${lend}`)
    expect(next.headers.get('content-type')).toBe('image/png')
    expect(t.shots()).toBe(2)
  })

  it('an ask made after the person went on, while the shot from before the pause is still out, gets a frame of its own', async () => {
    const t = world()
    const lend = await watching(t)
    const release = t.holdShots()
    void t.read(`/device/observe/frame?lend=${lend}`)
    await flush()
    t.acts().pause()
    t.acts().resume()
    const asked = t.call(`/device/observe/frame?lend=${lend}`)
    await flush()
    release()
    expect((await asked).headers.get('content-type')).toBe('image/png')
    expect(t.shots()).toBe(2)
  })

  it('a frame being taken when the page itself pauses is answered as paused too', async () => {
    const t = world()
    const lend = await watching(t)
    const release = t.holdShots()
    const asked = t.read(`/device/observe/frame?lend=${lend}`)
    await flush()
    await t.read(`/device/observe/pause?lend=${lend}`, { method: 'POST' })
    expect((await asked).body).toEqual({ kind: 'paused' })
    release()
  })

  it('no pointer is sampled while a lend is paused', async () => {
    const t = world()
    const lend = await watching(t)
    t.acts().pause()
    t.ticks[0]?.()
    t.acts().resume()
    const answer = await t.call(`/device/observe/frame?lend=${lend}`)
    expect(JSON.parse(answer.headers.get('x-omne-pointer') ?? '[]')).toEqual([])
  })
})

describe('what the page hears of the pick', () => {
  it('waits while the person picks, then says the window and whether they want another', async () => {
    const t = world()
    const lend = await asking(t)
    let heard: unknown
    void t.read(`/device/observe/settled?lend=${lend}`).then(answer => (heard = answer.body))
    await flush()
    expect(heard).toBeUndefined()
    t.picks[0]!({ id: 'w1', app: 'Editor', title: 'notes.txt' }, true)
    await flush()
    expect(heard).toEqual({ kind: 'watching', app: 'Editor', title: 'notes.txt', more: true })
  })

  it('asked after the pick, it answers at once; a pick without shift says no more', async () => {
    const t = world()
    const lend = await watching(t)
    expect((await t.read(`/device/observe/settled?lend=${lend}`)).body).toEqual({
      kind: 'watching',
      app: 'Editor',
      title: 'notes.txt',
      more: false,
    })
  })

  it('the person not picking is told as the end of the lend, with its reason', async () => {
    const t = world()
    const lend = await asking(t)
    const heard = t.read(`/device/observe/settled?lend=${lend}`)
    t.picks[0]!(undefined)
    expect((await heard).body).toEqual({ kind: 'ended', why: 'person-did-not-pick' })
    expect((await t.read(`/device/observe/settled?lend=${lend}`)).body).toEqual({
      kind: 'ended',
      why: 'person-did-not-pick',
    })
  })

  it('a lend this page never had is told as such', async () => {
    const t = world()
    expect((await t.read('/device/observe/settled?lend=lend-9')).body).toEqual({
      kind: 'no-such-lend',
    })
  })
})

describe('the mark stays on the window without any frame being asked', () => {
  const moved = { x: 300, y: 40, width: 400, height: 200 }

  it('follows the window to where it is now, with what covers it', async () => {
    const t = world()
    await watching(t)
    const cover = windowOf({ id: 'top', bounds: { x: 350, y: 60, width: 50, height: 50 } })
    t.see([cover, windowOf({ bounds: moved })])
    expect(t.tracks).toHaveLength(1)
    t.tracks[0]!()
    await flush()
    expect(t.marks[0]?.follows).toEqual([{ bounds: moved, covering: [cover.bounds] }])
    expect(t.shots()).toBe(0)
  })

  it('a paused lend is followed too', async () => {
    const t = world()
    await watching(t)
    t.acts().pause()
    t.see([windowOf({ bounds: moved })])
    t.tracks[0]!()
    await flush()
    expect(t.marks[0]?.follows).toEqual([moved])
  })

  it('the window closing ends the lend at the next look, and the mark comes down', async () => {
    const t = world()
    const lend = await watching(t)
    t.see([])
    t.tracks[0]!()
    await flush()
    expect(t.marks[0]?.down).toBe(true)
    expect((await t.read(`/device/observe/frame?lend=${lend}`)).body).toEqual({
      kind: 'ended',
      why: 'target-gone',
    })
    expect(t.tracks).toHaveLength(0)
  })

  it('nothing looks while no lend is marked', async () => {
    const t = world()
    await asking(t)
    await asking(t)
    expect(t.tracks).toHaveLength(0)
  })
})

describe('what the person sees lent, and does to it without the page', () => {
  it('lists each marked lend with its window and its look, and tells when that changes', async () => {
    const t = world()
    let told = 0
    const stop = t.device.changed(() => (told += 1))
    expect(t.device.lends()).toEqual([])
    const lend = await watching(t)
    expect(t.device.lends()).toEqual([
      { lend, app: 'Editor', title: 'notes.txt', look: 'watching' },
    ])
    const afterPick = told
    expect(afterPick).toBeGreaterThan(0)
    t.acts().pause()
    expect(t.device.lends()).toEqual([{ lend, app: 'Editor', title: 'notes.txt', look: 'paused' }])
    expect(told).toBe(afterPick + 1)
    t.acts().pause()
    expect(told).toBe(afterPick + 1)
    stop()
    t.acts().takeBack()
    expect(t.device.lends()).toEqual([])
    expect(told).toBe(afterPick + 1)
  })

  it('a lend still being picked for is not listed', async () => {
    const t = world()
    await asking(t)
    expect(t.device.lends()).toEqual([])
  })

  it('the person acting on a lend that is not there changes nothing', async () => {
    const t = world()
    const lend = await watching(t)
    t.device.person('lend-9', 'take-back')
    expect(t.device.lends()).toEqual([
      { lend, app: 'Editor', title: 'notes.txt', look: 'watching' },
    ])
  })
})

describe('the clock and the pointer', () => {
  it('the port reads out the main process clock, the one every frame is stamped with', async () => {
    const t = world()
    const first = (await t.read('/device/observe/now')).body['now'] as number
    const second = (await t.read('/device/observe/now')).body['now'] as number
    expect(second).toBeGreaterThan(first)
  })

  it('the pointer is where it is in the target, from zero to one', () => {
    const bounds = { x: 100, y: 100, width: 400, height: 200 }
    expect(pointerIn(bounds, [], { x: 100, y: 100 })).toEqual({ x: 0, y: 0 })
    expect(pointerIn(bounds, [], { x: 300, y: 200 })).toEqual({ x: 0.5, y: 0.5 })
    expect(pointerIn(bounds, [], { x: 499, y: 299 })).toEqual({ x: 0.9975, y: 0.995 })
  })

  it('a pointer outside the target, or over a window in front of it, is told as outside and carries no place', () => {
    const bounds = { x: 100, y: 100, width: 400, height: 200 }
    expect(pointerIn(bounds, [], { x: 99, y: 150 })).toBeUndefined()
    expect(pointerIn(bounds, [], { x: 500, y: 150 })).toBeUndefined()
    expect(
      pointerIn(bounds, [{ x: 200, y: 100, width: 50, height: 50 }], { x: 220, y: 120 }),
    ).toBeUndefined()
  })

  it('samples taken over a covering window are given to the page as outside', async () => {
    const t = world()
    t.see([
      windowOf({ id: 'top', pid: 43, bounds: { x: 150, y: 100, width: 100, height: 100 } }),
      windowOf(),
    ])
    const lend = await watching(t)
    await t.call(`/device/observe/frame?lend=${lend}`)
    t.points({ x: 180, y: 150 })
    t.ticks[0]!()
    t.points({ x: 300, y: 200 })
    t.ticks[0]!()
    const answer = await t.call(`/device/observe/frame?lend=${lend}`)
    expect(JSON.parse(answer.headers.get('x-omne-pointer') ?? '[]')).toEqual([
      { at: expect.any(Number), outside: true },
      { at: expect.any(Number), x: 0.5, y: 0.5 },
    ])
    expect(JSON.parse(answer.headers.get('x-omne-covering') ?? '[]')).toEqual([
      { x: 150, y: 100, width: 100, height: 100 },
    ])
  })
})

describe('one shot at a time', () => {
  it('a second ask while one is out is answered by that same shot: no second shot is taken', async () => {
    const t = world()
    const lend = await watching(t)
    const release = t.holdShots()
    const first = t.call(`/device/observe/frame?lend=${lend}`)
    const second = t.call(`/device/observe/frame?lend=${lend}`)
    await flush()
    release()
    const answers = await Promise.all([first, second])
    expect(answers.map(each => each.headers.get('content-type'))).toEqual([
      'image/png',
      'image/png',
    ])
    expect(answers.map(each => each.headers.get('x-omne-taken-at'))).toEqual(
      Array(2).fill(answers[0]!.headers.get('x-omne-taken-at')),
    )
    expect((await answers[1]!.arrayBuffer()).byteLength).toBe(PNG.length)
    expect(t.shots()).toBe(1)
  })

  it('the port answers nothing it does not serve', async () => {
    const t = world()
    expect((await t.read('/device/observe/nowhere', { method: 'POST' })).status).toBe(404)
    expect(t.device.route(new Request(`${ORIGIN}/device/figure`))).toBeUndefined()
  })
})

describe('pointing at a place in the watched window', () => {
  const pointing = (lend: string, body: unknown) =>
    ({ method: 'POST', body: JSON.stringify(body) }) as RequestInit & { lend?: string }

  it('draws the mark where the page pointed, with the words it gave', async () => {
    const t = world()
    const lend = await watching(t)
    const answer = await t.read(
      `/device/observe/point?lend=${lend}`,
      pointing(lend, { x: 0.62, y: 0.41, words: '这个' }),
    )
    expect(answer.body).toEqual({ kind: 'pointed' })
    expect(t.marks[0]!.points).toEqual([{ at: { x: 0.62, y: 0.41 }, words: '这个' }])
  })

  it('refuses a place outside the window rather than drawing somewhere else', async () => {
    const t = world()
    const lend = await watching(t)
    for (const at of [
      { x: 1.2, y: 0.5 },
      { x: -0.1, y: 0.5 },
      { x: 0.5, y: Number.NaN },
      { x: '0.5', y: 0.5 },
      {},
    ]) {
      const answer = await t.read(`/device/observe/point?lend=${lend}`, pointing(lend, at))
      expect(answer.body).toEqual({ kind: 'cannot', why: 'the-place-is-not-in-the-target' })
    }
    expect(t.marks[0]!.points).toEqual([])
  })

  it('keeps the words short: a label, not a sentence the person must read', async () => {
    const t = world()
    const lend = await watching(t)
    await t.read(
      `/device/observe/point?lend=${lend}`,
      pointing(lend, { x: 0.5, y: 0.5, words: '很'.repeat(80) }),
    )
    expect(t.marks[0]!.points[0]!.words).toHaveLength(40)
  })

  it('draws nothing on a lend the person paused, and says it is paused', async () => {
    const t = world()
    const lend = await watching(t)
    t.acts().pause()
    const answer = await t.read(
      `/device/observe/point?lend=${lend}`,
      pointing(lend, { x: 0.5, y: 0.5, words: '这个' }),
    )
    expect(answer.body).toEqual({ kind: 'paused' })
    expect(t.marks[0]!.points).toEqual([])
  })

  it('says there is no such lend when nothing was ever lent', async () => {
    const t = world()
    const answer = await t.read(
      '/device/observe/point?lend=lend-9',
      pointing('lend-9', { x: 0.5, y: 0.5, words: '这个' }),
    )
    expect(answer.body).toEqual({ kind: 'no-such-lend' })
  })
})

describe('a lend belongs to the borrower that made it', () => {
  /** A second borrower of the same port, as a second plugin would be. */
  const another = async (t: ReturnType<typeof world>) => {
    const answer = await t.plain('/device/observe/token', { method: 'POST' })
    const told = (await answer.json()) as Readonly<{ token: string }>
    return told.token
  }
  const speaking = (
    t: ReturnType<typeof world>,
    token: string,
    what: string,
    lend: string,
    init?: RequestInit,
  ) => t.read(`/device/observe/${what}?lend=${lend}&as=${encodeURIComponent(token)}`, init)

  it('says there is no such lend to a borrower that did not make it, for every way', async () => {
    const t = world()
    const lend = await watching(t)
    const other = await another(t)
    expect(other).not.toBe(await t.borrower())
    for (const what of ['frame', 'settled']) {
      expect((await speaking(t, other, what, lend)).body).toEqual({ kind: 'no-such-lend' })
    }
    for (const what of ['pause', 'resume', 'release']) {
      expect((await speaking(t, other, what, lend, { method: 'POST' })).body).toEqual({
        kind: 'no-such-lend',
      })
    }
    const pointed = await speaking(t, other, 'point', lend, {
      method: 'POST',
      body: JSON.stringify({ x: 0.5, y: 0.5, words: '这个' }),
    })
    expect(pointed.body).toEqual({ kind: 'no-such-lend' })
  })

  it('leaves the lend of the one who made it alone: nothing was paused, released or drawn', async () => {
    const t = world()
    const lend = await watching(t)
    const other = await another(t)
    await speaking(t, other, 'pause', lend, { method: 'POST' })
    await speaking(t, other, 'release', lend, { method: 'POST' })
    await speaking(t, other, 'point', lend, {
      method: 'POST',
      body: JSON.stringify({ x: 0.5, y: 0.5, words: '这个' }),
    })
    expect(t.marks[0]!.down).toBe(false)
    expect(t.marks[0]!.looks).not.toContain('paused')
    expect(t.marks[0]!.points).toEqual([])
    // And the one who made it still has it: a frame of its own comes back, not an answer about a lend.
    expect((await t.call(`/device/observe/frame?lend=${lend}`)).status).toBe(200)
  })

  it('a number nobody holds, and a token nobody was given, are the same answer', async () => {
    const t = world()
    await watching(t)
    expect((await t.read('/device/observe/frame?lend=lend-9')).body).toEqual({
      kind: 'no-such-lend',
    })
    expect((await speaking(t, 'made-up', 'frame', 'lend-1')).body).toEqual({ kind: 'no-such-lend' })
  })

  it('asking to watch without a token given by this page builds no lend', async () => {
    const t = world()
    const answer = await t.read('/device/observe/watch?as=made-up', ask)
    expect(answer.body).toEqual({ kind: 'no-such-lend' })
    expect(t.picks).toEqual([])
  })

  it('two borrowers each watch their own window and neither sees the other’s', async () => {
    const t = world()
    const mine = await watching(t)
    const other = await another(t)
    const asked = await t.read(`/device/observe/watch?as=${encodeURIComponent(other)}`, ask)
    const theirs = String(asked.body['lend'])
    expect(theirs).not.toBe(mine)
    // Each sees its own and not the other's. Theirs has not been picked yet, so it answers that it has not
    // started; mine is being watched, so a frame of it comes back.
    expect((await t.call(`/device/observe/frame?lend=${mine}`)).status).toBe(200)
    expect((await speaking(t, other, 'frame', theirs)).body).toEqual({ kind: 'not-started' })
    expect((await speaking(t, other, 'frame', mine)).body).toEqual({ kind: 'no-such-lend' })
    expect((await t.read(`/device/observe/frame?lend=${theirs}`)).body).toEqual({
      kind: 'no-such-lend',
    })
  })

  it('the page going away takes the tokens with it', async () => {
    const t = world()
    const lend = await watching(t)
    const was = await t.borrower()
    t.device.pageGone()
    expect((await speaking(t, was, 'frame', lend)).body).toEqual({ kind: 'no-such-lend' })
  })
})
