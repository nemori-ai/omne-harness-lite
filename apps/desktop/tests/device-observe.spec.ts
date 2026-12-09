import { describe, expect, it } from 'vitest'
import type { ScreenWindow, WindowBackend, WindowCapture } from '@omne-harness/screen'
import {
  deviceObserve,
  pointerIn,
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
    down: boolean
    up: () => void
  }[] = []
  const picks: ((target: Target | undefined) => void)[] = []
  const cancelled: number[] = []
  const ticks: (() => void)[] = []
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
  let at = { x: 300, y: 200 }
  let clock = 1000
  const windows: WindowBackend = {
    name: 'fake',
    verification: 'contract-suite',
    list: async () => listed,
    capture: async () => {
      shots += 1
      if (shot === 'throw') throw new Error('capture blew up')
      return shot
    },
  }
  const device = deviceObserve({
    permission: () => permission,
    windows: async () => windows,
    pick: (_why, chosen) => {
      picks.push(chosen)
      const at = picks.length - 1
      return () => cancelled.push(at)
    },
    mark: (target, bounds, acts) => {
      let settle = () => {}
      const mark: Mark = {
        up: () => new Promise<void>(done => (settle = done)),
        look: look => void marks[marks.length - 1]?.looks.push(look),
        follow: bounds => void marks[marks.length - 1]?.follows.push(bounds),
        down: () => void (marks[marks.length - 1]!.down = true),
      }
      marks.push({
        target,
        bounds,
        looks: [],
        follows: [],
        down: false,
        up: () => settle(),
        ...acts,
      })
      return mark
    },
    cursor: () => at,
    ownPid: 7,
    now: () => (clock += 10),
    every: (_ms, tick) => {
      ticks.push(tick)
      return () => void ticks.splice(ticks.indexOf(tick), 1)
    },
    ...over,
  })
  const call = async (path: string, init?: RequestInit) => {
    const answer = await device.route(new Request(`${ORIGIN}${path}`, init))
    if (answer === undefined) throw new Error(`no route: ${path}`)
    return answer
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
    call,
    read,
    acts: () =>
      marks[marks.length - 1] as unknown as Mark & {
        pause(): void
        resume(): void
        takeBack(): void
      },
    shots: () => shots,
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
  t.picks[0]!({ kind: 'window', id: 'w1', app: 'Editor', title: 'notes.txt' })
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
    t.picks[0]!({ kind: 'window', id: 'w1', app: 'Editor', title: 'notes.txt' })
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
  it('a second ask while one is out is refused, and no second shot is taken', async () => {
    const t = world()
    const lend = await watching(t)
    const first = t.call(`/device/observe/frame?lend=${lend}`)
    const second = await t.read(`/device/observe/frame?lend=${lend}`)
    expect(second.body).toEqual({ kind: 'already-asking' })
    expect((await first).status).toBe(200)
  })

  it('the port answers nothing it does not serve', async () => {
    const t = world()
    expect((await t.read('/device/observe/nowhere', { method: 'POST' })).status).toBe(404)
    expect(t.device.route(new Request(`${ORIGIN}/device/figure`))).toBeUndefined()
  })
})
