import { describe, expect, it } from 'vitest'
import {
  deskMotion,
  edgeNear,
  placeAt,
  placeOf,
  FOLD_MS,
  POLL_MS,
  TAB_PX,
  type Display,
  type Place,
  type Point,
  type Rect,
} from '../src/main/widget-motion.ts'

const LEFT_SCREEN: Display = { id: 1, workArea: { x: 0, y: 25, width: 1440, height: 875 } }
const RIGHT_SCREEN: Display = { id: 2, workArea: { x: 1440, y: 0, width: 1920, height: 1080 } }
const CLOCK = {
  key: 'clock.face',
  title: '番茄钟',
  width: 220,
  height: 150,
  edge: 'right' as const,
}

/** Two screens, a cursor the test moves, and a clock the test turns. */
function world(displays: Display[] = [LEFT_SCREEN, RIGHT_SCREEN]) {
  let now = 0
  let cursor: Point = { x: 700, y: 400 }
  let screens = displays
  const due: { at: number; ms: number; run: () => void; live: boolean }[] = []
  const kept = new Map<string, Place>()
  const nearest = (point: Point) =>
    screens.find(
      each => point.x >= each.workArea.x && point.x < each.workArea.x + each.workArea.width,
    ) ?? screens[0]!
  const motion = deskMotion(
    {
      all: () => screens,
      primary: () => screens[0]!,
      nearest,
      cursor: () => cursor,
    },
    {
      now: () => now,
      after: (ms, run) => {
        const one = { at: now + ms, ms, run, live: true }
        due.push(one)
        return () => void (one.live = false)
      },
    },
    (key, place) => void kept.set(key, place),
  )
  /** Turns the clock on by this many ms, running what falls due on the way. */
  const pass = (ms: number) => {
    const end = now + ms
    for (;;) {
      const next = due.filter(one => one.live && one.at <= end).toSorted((a, b) => a.at - b.at)[0]
      if (next === undefined) break
      next.live = false
      now = next.at
      next.run()
    }
    now = end
  }
  const window = () => {
    const one = {
      placed: [] as Rect[],
      shown: 0,
      place: (bounds: Rect) => void one.placed.push(bounds),
      show: () => void (one.shown += 1),
      close: () => undefined,
      gone: () => false,
    }
    return one
  }
  /** How long the next poll waits: the interval it was asked for, not what is left of it. */
  const nextPoll = () => due.filter(one => one.live).map(one => one.ms)
  return {
    motion,
    pass,
    window,
    kept,
    nextPoll,
    moveTo: (point: Point) => void (cursor = point),
    screens: (next: Display[]) => void (screens = next),
  }
}

describe('where a widget goes', () => {
  it('goes flush to its own edge on the screen of the cursor when nothing is kept', () => {
    const screens = {
      all: () => [LEFT_SCREEN, RIGHT_SCREEN],
      primary: () => LEFT_SCREEN,
      nearest: () => RIGHT_SCREEN,
      cursor: () => ({ x: 2000, y: 300 }),
    }
    expect(placeOf(CLOCK, undefined, screens).bounds).toEqual({
      x: 3140,
      y: 12,
      width: 220,
      height: 150,
    })
  })

  it('goes back to the same share of the work area of its screen, kept as ratios', () => {
    const bounds = { x: 600, y: 300, width: 220, height: 150 }
    const place = placeAt(bounds, LEFT_SCREEN, null)
    expect(place).toEqual({ display: 1, rx: 600 / 1220, ry: 275 / 725, edge: null })
    const screens = {
      all: () => [LEFT_SCREEN],
      primary: () => LEFT_SCREEN,
      nearest: () => LEFT_SCREEN,
      cursor: () => ({ x: 0, y: 0 }),
    }
    expect(placeOf(CLOCK, place, screens)).toEqual({ display: LEFT_SCREEN, edge: null, bounds })
  })

  it('falls to the primary screen at its own edge when its screen is gone', () => {
    const screens = {
      all: () => [LEFT_SCREEN],
      primary: () => LEFT_SCREEN,
      nearest: () => LEFT_SCREEN,
      cursor: () => ({ x: 0, y: 0 }),
    }
    const placed = placeOf(CLOCK, { display: 2, rx: 0.5, ry: 0.5, edge: null }, screens)
    expect(placed.display).toBe(LEFT_SCREEN)
    expect(placed.edge).toBe('right')
    expect(placed.bounds.x).toBe(1220)
  })

  it('snaps to an edge within 24 px of it', () => {
    const area = LEFT_SCREEN.workArea
    expect(edgeNear({ x: 24, y: 100, width: 220, height: 150 }, area)).toBe('left')
    expect(edgeNear({ x: 25, y: 100, width: 220, height: 150 }, area)).toBe(null)
    expect(edgeNear({ x: 1196, y: 100, width: 220, height: 150 }, area)).toBe('right')
    expect(edgeNear({ x: 1195, y: 100, width: 220, height: 150 }, area)).toBe(null)
  })
})

describe('a docked widget under the cursor', () => {
  it('tucks to a 10 px tab once the cursor came in and left for 350 ms, and opens after 140 ms on the tab', () => {
    const t = world()
    const window = t.window()
    t.motion.add('clock.face', CLOCK, undefined, window)
    expect(window.placed.at(-1)).toEqual({ x: 1220, y: 37, width: 220, height: 150 })
    t.moveTo({ x: 1300, y: 100 })
    t.pass(POLL_MS.near)
    t.moveTo({ x: 700, y: 100 })
    t.pass(300)
    expect(window.placed).toHaveLength(1)
    t.pass(100)
    t.pass(FOLD_MS)
    expect(window.placed.at(-1)).toEqual({ x: 1440 - TAB_PX, y: 37, width: TAB_PX, height: 150 })
    expect(window.placed.length).toBeGreaterThan(2)
    expect(window.placed.slice(1).every(one => one.x + one.width === 1440)).toBe(true)
    t.moveTo({ x: 1435, y: 100 })
    let rested = 0
    while (window.placed.at(-1)?.width === TAB_PX && rested < 1_000) {
      t.pass(10)
      rested += 10
    }
    expect(rested).toBeGreaterThanOrEqual(140)
    expect(rested).toBeLessThanOrEqual(POLL_MS.idle + 140 + POLL_MS.near)
    t.pass(FOLD_MS)
    expect(window.placed.at(-1)).toEqual({ x: 1220, y: 37, width: 220, height: 150 })
    expect(window.placed.every(one => one.x + one.width === 1440)).toBe(true)
  })

  it('reads the cursor every 90 ms far from a tab, every 40 ms near it, and not at all with nothing docked', () => {
    const t = world()
    t.motion.add(
      'free',
      { ...CLOCK, key: 'free' },
      { display: 1, rx: 0.5, ry: 0.5, edge: null },
      t.window(),
    )
    expect(t.nextPoll()).toEqual([])
    t.motion.add('clock.face', CLOCK, undefined, t.window())
    expect(t.nextPoll()).toEqual([POLL_MS.near])
    t.moveTo({ x: 1300, y: 100 })
    t.pass(POLL_MS.near)
    t.moveTo({ x: 100, y: 800 })
    t.pass(400 + 2 * FOLD_MS)
    expect(t.nextPoll()).toEqual([POLL_MS.idle])
    t.moveTo({ x: 1410, y: 100 })
    t.pass(POLL_MS.idle)
    expect(t.nextPoll()).toEqual([POLL_MS.near])
  })
})

describe('lifting a widget by its title bar', () => {
  it('follows the cursor every 16 ms and snaps to the edge it is dropped near, keeping where it is', () => {
    const t = world()
    const window = t.window()
    t.motion.add('clock.face', CLOCK, { display: 1, rx: 0.5, ry: 0.5, edge: null }, window)
    const start = window.placed.at(-1)!
    t.moveTo({ x: start.x + 10, y: start.y + 10 })
    t.motion.grip('clock.face')
    expect(t.nextPoll()).toEqual([POLL_MS.drag])
    t.moveTo({ x: 30, y: 300 })
    t.pass(POLL_MS.drag)
    expect(window.placed.at(-1)).toMatchObject({ x: 20, y: 290 })
    t.pass(100)
    t.motion.drop('clock.face')
    expect(window.placed.at(-1)).toMatchObject({ x: 0, y: 290 })
    expect(t.kept.get('clock.face')).toMatchObject({ display: 1, edge: 'left', rx: 0 })
  })

  it('does not count a drop within 80 ms of the lift', () => {
    const t = world()
    const window = t.window()
    t.motion.add('clock.face', CLOCK, { display: 1, rx: 0.5, ry: 0.5, edge: null }, window)
    t.motion.grip('clock.face')
    t.pass(79)
    t.motion.drop('clock.face')
    expect(t.kept.has('clock.face')).toBe(false)
    expect(t.nextPoll()).toEqual([expect.any(Number)])
    t.pass(1)
    t.motion.drop('clock.face')
    expect(t.kept.has('clock.face')).toBe(true)
  })

  it('drops by itself when the page said nothing and the cursor stayed still for 1 s', () => {
    const t = world()
    t.motion.add('clock.face', CLOCK, { display: 1, rx: 0.5, ry: 0.5, edge: null }, t.window())
    t.motion.grip('clock.face')
    t.pass(600)
    t.motion.heard()
    t.pass(900)
    expect(t.kept.has('clock.face')).toBe(false)
    t.pass(200)
    expect(t.kept.has('clock.face')).toBe(true)
  })

  it('keeps holding while the cursor moves, though the page is silent', () => {
    const t = world()
    t.motion.add('clock.face', CLOCK, { display: 1, rx: 0.5, ry: 0.5, edge: null }, t.window())
    t.motion.grip('clock.face')
    for (let step = 0; step < 10; step += 1) {
      t.moveTo({ x: 300 + step * 20, y: 300 })
      t.pass(200)
    }
    expect(t.kept.has('clock.face')).toBe(false)
  })

  it('lands on the screen the cursor is on', () => {
    const t = world()
    const window = t.window()
    t.motion.add('clock.face', CLOCK, { display: 1, rx: 0.5, ry: 0.5, edge: null }, window)
    t.moveTo(window.placed.at(-1)!)
    t.motion.grip('clock.face')
    t.moveTo({ x: 2400, y: 500 })
    t.pass(100)
    t.motion.drop('clock.face')
    expect(t.kept.get('clock.face')).toMatchObject({ display: 2, edge: null })
  })
})

describe('the shortcut', () => {
  it('opens a tucked widget and holds it; pressed again it lets go and tucks what the cursor is not in', () => {
    const t = world()
    const window = t.window()
    t.motion.add('clock.face', CLOCK, undefined, window)
    t.moveTo({ x: 1300, y: 100 })
    t.pass(POLL_MS.near)
    t.moveTo({ x: 100, y: 800 })
    t.pass(400 + 2 * FOLD_MS)
    expect(window.placed.at(-1)?.width).toBe(TAB_PX)
    t.motion.summonOrRelease()
    t.pass(FOLD_MS)
    expect(window.placed.at(-1)?.width).toBe(220)
    t.pass(1_000)
    expect(window.placed.at(-1)?.width).toBe(220)
    t.motion.summonOrRelease()
    t.pass(FOLD_MS)
    expect(window.placed.at(-1)?.width).toBe(TAB_PX)
  })
})

describe('the edges and the tab', () => {
  it('snaps flush to the right edge when dropped near it, and lifts nothing tucked', () => {
    const t = world()
    const window = t.window()
    t.motion.add('clock.face', CLOCK, { display: 1, rx: 0.5, ry: 0.5, edge: null }, window)
    const start = window.placed.at(-1)!
    t.moveTo({ x: start.x, y: start.y })
    t.motion.grip('clock.face')
    t.moveTo({ x: 1210, y: start.y })
    t.pass(100)
    t.motion.drop('clock.face')
    expect(window.placed.at(-1)).toEqual({ x: 1220, y: start.y, width: 220, height: 150 })
    t.moveTo({ x: 1300, y: start.y + 10 })
    t.pass(POLL_MS.near)
    t.moveTo({ x: 100, y: 800 })
    t.pass(400 + 2 * FOLD_MS)
    expect(window.placed.at(-1)?.width).toBe(TAB_PX)
    const placed = window.placed.length
    t.motion.grip('clock.face')
    t.pass(100)
    expect(window.placed).toHaveLength(placed)
  })

  it('keeps a tucked widget tucked and a free one free when the screens change', () => {
    const t = world()
    const docked = t.window()
    const free = t.window()
    t.motion.add('clock.face', CLOCK, undefined, docked)
    t.motion.add(
      'free',
      { ...CLOCK, key: 'free' },
      { display: 1, rx: 0.5, ry: 0.5, edge: null },
      free,
    )
    t.moveTo({ x: 1300, y: 100 })
    t.pass(POLL_MS.near)
    t.moveTo({ x: 100, y: 800 })
    t.pass(400)
    t.motion.displaysChanged()
    expect(docked.placed.at(-1)?.width).toBe(TAB_PX)
    expect(free.placed.at(-1)).toEqual({ x: 610, y: 388, width: 220, height: 150 })
  })

  it('forgets a lift when its widget goes, and answers no place for one it never had', () => {
    const t = world()
    t.motion.add('clock.face', CLOCK, { display: 1, rx: 0.5, ry: 0.5, edge: null }, t.window())
    t.motion.grip('clock.face')
    expect(t.motion.remove('clock.face')).toMatchObject({ display: 1, edge: null })
    t.pass(100)
    t.motion.drop('clock.face')
    expect(t.kept.size).toBe(0)
    expect(t.motion.remove('other')).toBeUndefined()
  })
})

describe('when the screens change', () => {
  it('moves each widget back to the same share of its screen, or to the primary one at its own edge', () => {
    const t = world()
    const window = t.window()
    t.motion.add('clock.face', CLOCK, { display: 2, rx: 0.5, ry: 0.5, edge: null }, window)
    expect(window.placed.at(-1)).toEqual({ x: 2290, y: 465, width: 220, height: 150 })
    t.screens([LEFT_SCREEN, { id: 2, workArea: { x: 1440, y: 0, width: 2560, height: 1440 } }])
    t.motion.displaysChanged()
    expect(window.placed.at(-1)).toEqual({ x: 2610, y: 645, width: 220, height: 150 })
    t.screens([LEFT_SCREEN])
    t.motion.displaysChanged()
    expect(window.placed.at(-1)).toEqual({ x: 1220, y: 37, width: 220, height: 150 })
    expect(t.kept.get('clock.face')).toMatchObject({ display: 1, edge: 'right' })
  })
})
