import { describe, expect, it } from 'vitest'
import type { ScreenWindow } from '@omne-harness/screen'
import {
  hoverAt,
  layerView,
  nameOf,
  pickStepped,
  SHUT,
  type Hover,
  type PickEvent,
  type PickState,
  type Whole,
} from '../src/main/observe-pick.ts'

const OWN = 7
const windowOf = (id: string, over: Partial<ScreenWindow> = {}): ScreenWindow => ({
  id,
  pid: 42,
  app: 'Editor',
  title: `${id}.txt`,
  bounds: { x: 100, y: 100, width: 400, height: 200 },
  ...over,
})
const on = (window: ScreenWindow): Hover => ({ kind: 'window', window, covering: [] })
const picking = (...waiting: string[]): PickState => ({ kind: 'picking', waiting })
const LINGERING: PickState = { kind: 'lingering' }
const click = (hover: Hover, more = false): PickEvent => ({ kind: 'clicked', hover, more })

describe('the window under the pointer', () => {
  const back = windowOf('back', { bounds: { x: 0, y: 0, width: 800, height: 600 } })
  const front = windowOf('front', { bounds: { x: 100, y: 100, width: 200, height: 200 } })
  const mine = windowOf('mine', { pid: OWN, bounds: { x: 500, y: 0, width: 300, height: 300 } })

  it('is the first of the listing, front to back, that holds the point', () => {
    expect(hoverAt([front, mine, back], { x: 150, y: 150 }, OWN)).toEqual({
      kind: 'window',
      window: front,
      covering: [],
    })
  })

  it('carries the rectangles of the windows in front of it that overlap it', () => {
    expect(hoverAt([front, mine, back], { x: 50, y: 50 }, OWN)).toEqual({
      kind: 'window',
      window: back,
      covering: [front.bounds, mine.bounds],
    })
  })

  it('is no window of another application where this application is in front', () => {
    expect(hoverAt([front, mine, back], { x: 600, y: 100 }, OWN)).toEqual({ kind: 'own' })
  })

  it('is nothing where no window is', () => {
    expect(hoverAt([front, mine, back], { x: 900, y: 900 }, OWN)).toEqual({ kind: 'none' })
  })

  it('sees through a window too small to be looked at', () => {
    const speck = windowOf('speck', { bounds: { x: 140, y: 140, width: 20, height: 20 } })
    expect(hoverAt([speck, front, back], { x: 150, y: 150 }, OWN)).toMatchObject({
      kind: 'window',
      window: front,
    })
  })
})

describe('the picking layer, each cell of its table', () => {
  const editor = windowOf('w1')

  it('shut, a lend asks: the layer opens and that lend waits', () => {
    expect(pickStepped(SHUT, { kind: 'asked', lend: 'a' })).toEqual({
      state: picking('a'),
      effects: [{ kind: 'open' }],
    })
  })

  it('picking, a second lend asks: it waits behind the first', () => {
    expect(pickStepped(picking('a'), { kind: 'asked', lend: 'b' })).toEqual({
      state: picking('a', 'b'),
      effects: [],
    })
  })

  it('lingering, a lend asks: the layer stays and that lend waits', () => {
    expect(pickStepped(LINGERING, { kind: 'asked', lend: 'b' })).toEqual({
      state: picking('b'),
      effects: [],
    })
  })

  it('picking, a click on a window: the first lend has it and the layer shuts', () => {
    expect(pickStepped(picking('a'), click(on(editor)))).toEqual({
      state: SHUT,
      effects: [{ kind: 'chosen', lend: 'a', window: editor, more: false }, { kind: 'shut' }],
    })
  })

  it('picking with another lend behind, a click: the first has it and the next is picked for', () => {
    expect(pickStepped(picking('a', 'b'), click(on(editor)))).toEqual({
      state: picking('b'),
      effects: [{ kind: 'chosen', lend: 'a', window: editor, more: false }],
    })
  })

  it('picking, a click with shift held: the lend has it, says more, and the layer lingers', () => {
    expect(pickStepped(picking('a'), click(on(editor), true))).toEqual({
      state: LINGERING,
      effects: [{ kind: 'chosen', lend: 'a', window: editor, more: true }, { kind: 'linger' }],
    })
  })

  it('picking with another lend behind, a click with shift held: it goes on with the next', () => {
    expect(pickStepped(picking('a', 'b'), click(on(editor), true))).toEqual({
      state: picking('b'),
      effects: [{ kind: 'chosen', lend: 'a', window: editor, more: true }],
    })
  })

  it('picking, a click on this application: every waiting lend was not picked for, and the layer shuts', () => {
    expect(pickStepped(picking('a', 'b'), click({ kind: 'own' }))).toEqual({
      state: SHUT,
      effects: [
        { kind: 'not-chosen', lend: 'a' },
        { kind: 'not-chosen', lend: 'b' },
        { kind: 'shut' },
      ],
    })
  })

  it('picking, escape: the same as a click on this application', () => {
    expect(pickStepped(picking('a'), { kind: 'escaped' })).toEqual({
      state: SHUT,
      effects: [{ kind: 'not-chosen', lend: 'a' }, { kind: 'shut' }],
    })
  })

  it('picking, a click where no window is: nothing happens', () => {
    expect(pickStepped(picking('a'), click({ kind: 'none' }))).toEqual({
      state: picking('a'),
      effects: [],
    })
  })

  it('picking, a waiting lend ended by itself: it leaves the queue; the last one leaving shuts the layer', () => {
    expect(pickStepped(picking('a', 'b'), { kind: 'lend-ended', lend: 'a' })).toEqual({
      state: picking('b'),
      effects: [],
    })
    expect(pickStepped(picking('b'), { kind: 'lend-ended', lend: 'b' })).toEqual({
      state: SHUT,
      effects: [{ kind: 'shut' }],
    })
    expect(pickStepped(picking('b'), { kind: 'lend-ended', lend: 'other' })).toEqual({
      state: picking('b'),
      effects: [],
    })
  })

  it('lingering: a click on a window does nothing; escape, a click on this application and the time running out shut it', () => {
    expect(pickStepped(LINGERING, click(on(editor)))).toEqual({ state: LINGERING, effects: [] })
    expect(pickStepped(LINGERING, click({ kind: 'none' }))).toEqual({
      state: LINGERING,
      effects: [],
    })
    for (const event of [
      { kind: 'escaped' },
      click({ kind: 'own' }),
      { kind: 'linger-over' },
    ] as const)
      expect(pickStepped(LINGERING, event)).toEqual({ state: SHUT, effects: [{ kind: 'shut' }] })
  })

  it('shut: a lend ending, and anything that cannot reach a shut layer, changes nothing', () => {
    for (const event of [
      { kind: 'lend-ended', lend: 'a' },
      { kind: 'escaped' },
      { kind: 'linger-over' },
      click(on(editor)),
    ] as const)
      expect(pickStepped(SHUT, event)).toEqual({ state: SHUT, effects: [] })
  })

  it('picking: the time of a linger that is over running out changes nothing', () => {
    expect(pickStepped(picking('a'), { kind: 'linger-over' })).toEqual({
      state: picking('a'),
      effects: [],
    })
  })
})

describe('what one screen draws of the whole', () => {
  const left = { x: 0, y: 0, width: 1000, height: 800 }
  const right = { x: 1000, y: 0, width: 800, height: 600 }
  const editor = windowOf('w1', { bounds: { x: 900, y: 100, width: 300, height: 200 } })
  const whole: Whole = {
    app: 'omne',
    pick: {
      why: '看这个窗口',
      at: { x: 1100, y: 150 },
      hover: {
        kind: 'window',
        window: editor,
        covering: [{ x: 950, y: 90, width: 100, height: 50 }],
      },
    },
    marks: [
      {
        lend: 'a',
        bounds: { x: 10, y: 10, width: 100, height: 100 },
        covering: [],
        look: 'watching',
      },
      {
        lend: 'b',
        bounds: { x: 1200, y: 300, width: 100, height: 100 },
        covering: [],
        look: 'paused',
      },
      { lend: 'c', bounds: undefined, covering: [], look: 'watching' },
    ],
  }

  it('moves every rectangle into that screen and keeps only the marks that touch it', () => {
    expect(layerView(whole, right)).toEqual({
      app: 'omne',
      pick: {
        why: '看这个窗口',
        at: { x: 100, y: 150 },
        hover: {
          kind: 'window',
          name: 'Editor · w1.txt',
          rect: { x: -100, y: 100, width: 300, height: 200 },
          covered: [{ x: -50, y: 90, width: 100, height: 50 }],
        },
      },
      marks: [
        {
          lend: 'b',
          rect: { x: 200, y: 300, width: 100, height: 100 },
          covered: [],
          look: 'paused',
          point: null,
        },
      ],
    })
  })

  it('a pointer on another screen is not on this one, and the hovered window is drawn only where it reaches', () => {
    const seen = layerView(whole, left)
    expect(seen.pick).toMatchObject({ at: null, hover: { kind: 'window' } })
    expect(seen.marks.map(each => each.lend)).toEqual(['a'])
    const far = { x: 5000, y: 0, width: 100, height: 100 }
    expect(layerView(whole, far).pick).toMatchObject({ at: null, hover: null })
  })

  it('a screen takes only what reaches into it: touching its edge from outside is not reaching in', () => {
    const below = { x: 0, y: 800, width: 1000, height: 600 }
    const mark = (lend: string, x: number, y: number, width: number, height: number) => ({
      lend,
      bounds: { x, y, width, height },
      covering: [{ x: x + 10, y: y + 10, width: 5, height: 5 }],
      look: 'watching' as const,
    })
    const marks = [
      mark('left-edge', -100, 900, 100, 50),
      mark('right-edge', 1000, 900, 100, 50),
      mark('top-edge', 100, 700, 50, 100),
      mark('bottom-edge', 100, 1400, 50, 100),
      mark('above', 100, 100, 50, 50),
      mark('inside', 100, 900, 50, 50),
      mark('one-pixel-in', -99, 900, 100, 50),
    ]
    const seen = layerView({ app: 'omne', pick: null, marks }, below)
    expect(seen.marks.map(each => each.lend)).toEqual(['inside', 'one-pixel-in'])
    expect(seen.marks[0]).toEqual({
      lend: 'inside',
      rect: { x: 100, y: 100, width: 50, height: 50 },
      covered: [{ x: 110, y: 110, width: 5, height: 5 }],
      look: 'watching',
      point: null,
    })
  })

  it('the pointer and the hovered window are placed in a screen that does not start at the top', () => {
    const below = { x: 0, y: 800, width: 1000, height: 600 }
    const window = windowOf('w2', { bounds: { x: 200, y: 900, width: 300, height: 200 } })
    const picking: Whole = {
      app: 'omne',
      pick: { why: '', at: { x: 250, y: 950 }, hover: { kind: 'window', window, covering: [] } },
      marks: [],
    }
    expect(layerView(picking, below).pick).toEqual({
      why: '',
      at: { x: 250, y: 150 },
      hover: {
        kind: 'window',
        name: 'Editor · w2.txt',
        rect: { x: 200, y: 100, width: 300, height: 200 },
        covered: [],
      },
    })
    const unknown: Whole = { app: 'omne', pick: { why: 'a', at: null, hover: null }, marks: [] }
    expect(layerView(unknown, below).pick).toEqual({ why: 'a', at: null, hover: null })
  })

  it('names a window by its application alone when it has no title of its own', () => {
    expect(nameOf(windowOf('w', { title: '' }))).toBe('Editor')
    expect(nameOf(windowOf('w', { title: 'Editor' }))).toBe('Editor')
    expect(nameOf(windowOf('w', { title: 'a.txt' }))).toBe('Editor · a.txt')
  })

  it('this application and the empty desk are told as what they are, with no rectangle', () => {
    const own: Whole = { ...whole, pick: { why: '', at: { x: 5, y: 5 }, hover: { kind: 'own' } } }
    expect(layerView(own, left).pick).toEqual({
      why: '',
      at: { x: 5, y: 5 },
      hover: { kind: 'own' },
    })
    const none: Whole = { ...whole, pick: null }
    expect(layerView(none, left).pick).toBeNull()
  })
})

describe('where the page pointed, in a screen', () => {
  const marked = (point: Readonly<{ x: number; y: number; words: string }>) => ({
    app: 'omne',
    pick: null,
    marks: [
      {
        lend: 'a',
        bounds: { x: 200, y: 100, width: 400, height: 200 },
        covering: [],
        look: 'watching' as const,
        point,
      },
    ],
  })

  it('places it by the fractions of the window, in this screen’s own points', () => {
    const seen = layerView(marked({ x: 0.5, y: 0.25, words: '这个' }), {
      x: 100,
      y: 0,
      width: 800,
      height: 600,
    })
    // The window sits at 200,100 and is 400 by 200; half across and a quarter down is 400,150 of the desk.
    expect(seen.marks[0]!.point).toEqual({ x: 300, y: 150, words: '这个' })
  })

  it('rides along when the window moves, because it is a fraction and not a place on the desk', () => {
    const near = layerView(marked({ x: 0.25, y: 0.5, words: '' }), {
      x: 0,
      y: 0,
      width: 800,
      height: 600,
    })
    expect(near.marks[0]!.point).toEqual({ x: 300, y: 200, words: '' })
  })
})
