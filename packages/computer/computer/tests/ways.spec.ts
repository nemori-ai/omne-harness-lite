import type { ActStep, Allowed, ScreenPart } from '@omne-harness/computer-contract'
import { describe, expect, it } from 'vitest'
import { Desktop, type HandSpot, type SeenElement } from '../src/index.ts'
import {
  appFacts,
  scriptedActing,
  scriptedDesktop,
  scriptedEyes,
  seen,
  type ScriptedApp,
} from '../src/testing.ts'
import { byOf, cellOf, isOff } from '../src/seat.ts'
import { wayOf, type Way } from '../src/ways.ts'

type Done = Parameters<typeof wayOf>[0]
const at = (one: SeenElement, depth: number): SeenElement => ({ ...one, depth })
const ELEMENTS: readonly SeenElement[] = [
  at(seen('list', 'table', 'Files'), 0),
  at(seen('row', 'row', ''), 1),
  at(seen('cell', 'static text', 'a.txt'), 2),
  at(seen('pop', 'pop up button', 'Size', 'A4'), 0),
  at(seen('more', 'menu button', 'More'), 0),
  at(seen('slide', 'slider', 'Volume', '0.5'), 0),
  at({ ...seen('off', 'button', 'Undo'), states: ['disabled'] }, 0),
  at(seen('page', 'web area', 'Page'), 0),
  at(seen('link', 'link', 'Next'), 1),
  at(seen('webrow', 'row', ''), 1),
]
const POINT: HandSpot = { point: [10, 20], size: [800, 600] }
const on = (element: string): HandSpot => ({ element })
const click = (more: object = {}) =>
  ({ do: 'click', on: 'x', times: 1, held: [], ...more }) as Extract<ActStep, { do: 'click' }>

describe('the way of a step', () => {
  it.each<[string, Done, readonly (HandSpot | undefined)[], object]>([
    ['a click', click(), [on('cell')], { do: 'click', at: on('cell'), turn: true }],
    ['a click in a page', click(), [on('link')], { do: 'click', turn: false }],
    ['a click in a picture', click(), [POINT], { do: 'click', at: POINT }],
    [
      'one row more',
      click({ held: ['cmd'] }),
      [on('cell')],
      { do: 'rows', element: 'row', how: 'add' },
    ],
    ['rows up to one', click({ held: ['shift'] }), [on('row')], { do: 'rows', how: 'range' }],
    ['another key held on a row', click({ held: ['option'] }), [on('row')], { do: 'click' }],
    ['a row of a page', click({ held: ['cmd'] }), [on('webrow')], { do: 'click', turn: false }],
    [
      'an option',
      { do: 'pick', on: 'x', option: 'A5' },
      [on('pop')],
      { do: 'pick', element: 'pop', option: 'A5', turn: true },
    ],
    [
      'a value',
      { do: 'set', on: 'x', to: 0.2 },
      [on('slide')],
      { do: 'set', element: 'slide', to: 0.2 },
    ],
    [
      'a passage',
      { do: 'select', on: 'x', text: null },
      [on('cell')],
      { do: 'select', text: null },
    ],
    [
      'a command in the menu of an element',
      { do: 'menu', path: ['Rename'], on: 'r' },
      [on('cell')],
      { do: 'menu-of', at: { element: 'cell' }, path: ['Rename'] },
    ],
    [
      'a command in the menu of a button that has one',
      { do: 'menu', path: ['Two'], on: 'r' },
      [on('more')],
      { do: 'menu-of', at: { element: 'more' }, path: ['Two'] },
    ],
    [
      'a command in the menu of a place',
      { do: 'menu', path: ['Rename'], on: [1, 2] },
      [POINT],
      { do: 'menu-of', at: POINT, path: ['Rename'] },
    ],
    [
      'the pointer over a row',
      { do: 'hover', on: 'r' },
      [on('row')],
      { do: 'hover', at: { element: 'row' } },
    ],
    ['a command', { do: 'menu', path: ['File', 'Save'], on: null }, [], { path: ['File', 'Save'] }],
    [
      'scrolling',
      { do: 'scroll', on: null, by: 'up', pages: 2 },
      [],
      { element: null, by: 'up', pages: 2 },
    ],
    ['an action', { do: 'action', on: 'x', name: 'Flag' }, [on('row')], { element: 'row' }],
    ['a size', { do: 'window', to: [900, 700] }, [], { do: 'window', to: [900, 700] }],
    [
      'a drag',
      { do: 'drag', from: 'x', to: [1, 2] },
      [on('slide'), POINT],
      { do: 'drag', from: on('slide'), to: POINT, turn: true },
    ],
  ])('is chosen by what it touches: %s', (_, step, spots, wanted) => {
    expect(wayOf(step, spots, ELEMENTS)).toMatchObject({ step: wanted })
  })

  it.each<[string, Done, readonly (HandSpot | undefined)[], string]>([
    ['what opens a menu', click(), [on('pop')], 'opens-menu'],
    ['what opens a menu of commands', click(), [on('more')], 'opens-menu'],
    ['the right button', click({ held: ['control'] }), [on('cell')], 'opens-menu'],
    ['the right button on a place', click({ held: ['control'] }), [POINT], 'opens-menu'],
    [
      'a drag that begins on what opens a menu',
      { do: 'drag', from: 'x', to: 'y' },
      [on('pop'), POINT],
      'opens-menu',
    ],
    ['what is greyed out', click(), [on('off')], 'disabled'],
    ['what went', click(), [on('gone')], 'stale'],
    ['a reference of another window', click(), [undefined], 'stale'],
    ['an option of what has none', { do: 'pick', on: 'x', option: 'a' }, [on('slide')], 'unfit'],
    [
      'the far end of a drag that went',
      { do: 'drag', from: 'x', to: 'y' },
      [on('slide'), on('gone')],
      'stale',
    ],
  ])('is none for %s', (_, step, spots, why) => {
    expect(wayOf(step, spots, ELEMENTS)).toBe(why)
  })
})

describe('a key that hides or ends the application, fills the screen, or takes the place of what was copied', () => {
  const press = (key: string, ...held: ('cmd' | 'shift' | 'option' | 'control')[]) =>
    wayOf({ do: 'press', key, held }, [], ELEMENTS.slice(0, 7))
  it('is sent no more than the command of the menu is', () => {
    const none = [
      press('q', 'cmd'),
      press('h', 'cmd'),
      press('h', 'cmd', 'option'),
      press('f', 'cmd', 'control'),
      press('c', 'cmd'),
      press('c', 'cmd', 'option'),
      press('x', 'cmd'),
    ]
    expect(new Set(none)).toEqual(new Set(['touches-person']))
  })
  it('is another with other keys held', () => {
    const others = [
      press('q'),
      press('c'),
      press('f', 'cmd'),
      press('s', 'cmd'),
      press('v', 'cmd'),
      press('x', 'cmd', 'shift'),
      press('c', 'control'),
      press('h', 'control'),
      press('q', 'cmd', 'control'),
      press('x', 'cmd', 'option'),
      press('f', 'cmd', 'shift', 'control'),
    ]
    expect(others.every(way => typeof way === 'object')).toBe(true)
  })
})

const NOTES: Allowed = { app: 'Notes', class: 'ordinary', site: null }
async function opened(account?: ReturnType<typeof scriptedActing>['account']) {
  const app: ScriptedApp = {
    facts: appFacts('Notes'),
    run: 'notes#1',
    windows: [
      {
        id: '7',
        title: 'Plan',
        elements: [
          seen('a', 'pop up button', 'Size', 'A4'),
          seen('b', 'button', 'Go'),
          seen('c', 'button', 'Stay'),
        ],
      },
    ],
  }
  const paper = scriptedDesktop([app])
  const acting = scriptedActing(paper)
  const parts = account === undefined ? acting : { ...acting, account }
  const desktop = new Desktop({
    eyes: scriptedEyes(paper),
    ...parts,
    owner: async () => 'mine',
    given: [],
    tenant: { changes: async () => [], denied: async () => [] },
    now: () => '',
    mark: 'm',
  })
  const answer = await desktop.open('mine', 's', { allowed: NOTES, window: null })
  if (answer.kind === 'refused') throw new Error(answer.refusal.why)
  const { window } = answer.value.window
  const act = async (...steps: ActStep[]) => {
    const input = { allowed: NOTES, window, steps, look: false }
    const acted = await desktop.act('mine', 's', input)
    if (acted.kind === 'refused') throw new Error(acted.refusal.why)
    return acted.value
  }
  return { ...parts, desktop, window, act }
}

describe('a place in a picture', () => {
  it('is none before there was a picture, or outside it, and else one of the window', async () => {
    const { desktop, hands, window, act } = await opened()
    expect((await act({ ...click(), on: [10, 10] })).steps).toEqual([
      { end: 'refused', why: 'stale' },
    ])
    await desktop.shot('mine', 's', { allowed: NOTES, window, scope: null, longSide: 1000 })
    expect((await act({ ...click(), on: [1000, 10] })).steps).toEqual([
      { end: 'refused', why: 'stale' },
    ])
    expect(hands.did).toEqual([])
    await act({ ...click(), on: [500, 250] })
    // The picture is 1000 wide and shows 800 by 400 points of the window.
    expect(hands.did).toMatchObject([{ at: { point: [400, 200], size: [800, 600] } }])
  })

  it('is where a key goes once the pointer was put there, and nothing is pressed on the strength of that', async () => {
    const { desktop, hands, window, act } = await opened()
    await desktop.shot('mine', 's', { allowed: NOTES, window, scope: null, longSide: 1000 })
    const over = (on: string | readonly [number, number]): ActStep => ({ do: 'hover', on })
    const key: ActStep = { do: 'press', key: 'f4', held: [] }
    const ends = async (...steps: ActStep[]) => (await act(...steps)).steps.map(({ end }) => end)
    expect(await ends(over([500, 250]), key)).toEqual(['sent', 'sent'])
    expect(await ends(over([500, 250]), { ...click(), on: [500, 250] })).toEqual([
      'sent',
      'not-done',
    ])
    // What shows under it may well be told of there.
    expect(await ends(over(`${window}:b`), key)).toEqual(['sent', 'not-done'])
    expect(hands.did.map(step => step.do)).toEqual(['hover', 'key', 'hover', 'hover'])
  })

  it('counts from the corner of the part that was looked at more closely, as deep as one likes', async () => {
    const { desktop, hands, window, act } = await opened()
    const shot = (region: ScreenPart | null) =>
      desktop.shot('mine', 's', { allowed: NOTES, window, scope: null, region, longSide: 1000 })
    const refused = { kind: 'refused', refusal: { why: 'stale' } }
    expect(await shot({ x: 0, y: 0, width: 10, height: 10 })).toEqual(refused)
    await shot(null)
    // 80 by 40 points at 160, 80; and in there 8 by 4 at 200, 100.
    await shot({ x: 200, y: 100, width: 100, height: 50 })
    await shot({ x: 500, y: 250, width: 100, height: 50 })
    await act({ ...click(), on: [500, 250] })
    expect(hands.did).toMatchObject([{ at: { point: [204, 102] } }])
    for (const over of [{ x: 950 }, { y: 480 }, { width: 0 }, { x: -1 }])
      expect(await shot({ x: 0, y: 0, width: 100, height: 50, ...over })).toEqual(refused)
  })
})

describe('what the hands say of a step', () => {
  const pick = (window: string): ActStep => ({ do: 'pick', on: `${window}:a`, option: 'A5' })
  it('is done where it was read back, or was so already, and then the next is done', async () => {
    const { hands, window, act } = await opened()
    const answers = [{ kind: 'sent', kept: true }, { kind: 'already' }] as const
    hands.next = () => answers[hands.did.length - 1]!
    expect(await act(pick(window), pick(window))).toMatchObject({
      steps: [
        { end: 'done', proof: 'itself' },
        { end: 'done', proof: 'already' },
      ],
      stopped: null,
    })
  })
  it('is no more than sent where it was not read back, whatever else changed, and ends the rest', async () => {
    const { hands, window, act } = await opened()
    hands.next = () => ({ kind: 'sent', kept: false })
    expect(await act(pick(window), pick(window))).toMatchObject({
      steps: [{ end: 'sent' }, { end: 'not-done' }],
      stopped: 'unseen',
    })
  })
  it('tells what there is to choose from', async () => {
    const { hands, window, act } = await opened()
    hands.next = () => ({ kind: 'refused', why: 'no-such-choice', has: ['A4', 'A3'] })
    expect((await act(pick(window))).steps).toEqual([
      { end: 'refused', why: 'no-such-choice', has: ['A4', 'A3'] },
    ])
    for (const [more, told] of [
      [0, {}],
      [7, { more: 7 }],
    ] as const) {
      hands.next = () => ({ kind: 'refused', why: 'no-such-choice', has: ['A4'], more })
      expect((await act(pick(window))).steps).toEqual([
        { end: 'refused', why: 'no-such-choice', has: ['A4'], ...told },
      ])
    }
  })
})

describe('a way that touched what the person has', () => {
  const pick = (window: string): ActStep => ({ do: 'pick', on: `${window}:a`, option: 'A5' })
  const go = (window: string): ActStep => ({ ...click(), on: `${window}:b` })
  const settled = async () => {
    for (let turn = 0; turn < 10; turn += 1) await new Promise(setImmediate)
  }

  it('ends the batch, is off from the next step on, and others go on', async () => {
    const { hands, account, window, act } = await opened()
    hands.next = () => {
      hands.touch('front')
      return { kind: 'sent', kept: true }
    }
    expect(await act(pick(window), go(window))).toMatchObject({
      steps: [{ end: 'done' }, { end: 'not-done' }],
      stopped: 'seat',
    })
    hands.next = () => ({ kind: 'sent', kept: true })
    expect((await act(pick(window))).steps).toMatchObject([{ end: 'refused', why: 'no-quiet-way' }])
    expect((await act(go(window))).steps).toMatchObject([{ end: 'done' }])
    expect(hands.did).toHaveLength(2)
    await settled()
    expect(account.ways).toEqual({
      [JSON.stringify(['native pick', 'paper', 'key.notes', '1'])]: 'front',
    })
  })

  it('is off also when it was seen only after the batch was over', async () => {
    const { hands, window, act } = await opened()
    hands.next = () => ({ kind: 'sent', kept: true })
    expect((await act(pick(window))).stopped).toBeNull()
    hands.touch('order')
    expect((await act(pick(window))).steps).toMatchObject([{ end: 'refused', why: 'no-quiet-way' }])
  })

  it('is refused by the next holder of the same account, before anything is asked of the hands', async () => {
    const first = await opened()
    first.hands.next = () => ({ kind: 'sent', kept: true })
    await first.act(pick(first.window))
    first.hands.touch('front')
    await settled()
    const { hands, window, act } = await opened(first.account)
    expect((await act(pick(window))).steps).toMatchObject([{ end: 'refused', why: 'no-quiet-way' }])
    expect(hands.did).toEqual([])
  })

  it('is told also where it was the last step that touched it', async () => {
    const { hands, window, act } = await opened()
    hands.next = () => {
      hands.touch('order')
      return { kind: 'sent', kept: true }
    }
    expect(await act(pick(window))).toMatchObject({ steps: [{ end: 'done' }], stopped: 'seat' })
  })

  it.each(['clipboard', 'opened'])(
    'turns off that one control and not the way, where it is the control that did it: %s',
    async what => {
      const { hands, account, window, act } = await opened()
      hands.next = () => {
        hands.touch(what)
        return { kind: 'sent', kept: true }
      }
      expect(await act(go(window), pick(window))).toMatchObject({
        steps: [{ end: 'done' }, { end: 'not-done' }],
        stopped: 'seat',
      })
      hands.next = () => ({ kind: 'sent', kept: true })
      expect((await act(go(window))).steps).toMatchObject([
        { end: 'refused', why: 'touches-person' },
      ])
      expect((await act({ ...click(), on: `${window}:c` })).steps).toMatchObject([{ end: 'done' }])
      await settled()
      expect(Object.values(account.ways)).toEqual([what])
      expect(Object.keys(account.ways)[0]).toMatch(/^\["native click · button · /u)
    },
  )

  it('is known by the words of its control, its command or its keys, and by none where there are none', () => {
    const by = (step: Done, ...spots: HandSpot[]) =>
      byOf(wayOf(step, spots, ELEMENTS) as Way, ELEMENTS)
    const menu = (path: string[], on: string | null = null): Done => ({ do: 'menu', path, on })
    expect(by(click(), on('cell'))).toEqual({
      cell: 'native click',
      control: 'native click · static text · a.txt',
    })
    expect(by(menu(['File', 'Save'])).control).toMatch(/ menu · File · Save$/u)
    expect(by(menu(['New'], 'x'), on('cell')).control).toBe(
      'native menu-of · static text · a.txt · New',
    )
    expect(by({ do: 'press', key: 's', held: ['cmd'] }).control).toMatch(/ key · cmd · s$/u)
    expect(by(click(), on('row'))).toEqual({ cell: 'native click' })
    expect(by(click(), POINT)).toEqual({ cell: 'picture click' })
    const long = [seen('long', 'button', 'x'.repeat(500))]
    const { control } = byOf(wayOf(click(), [on('long')], long) as Way, long)
    expect(control!.length).toBeLessThan(150)
  })

  it('goes on where nothing names the control that did it', async () => {
    const { desktop, hands, account, window, act } = await opened()
    await desktop.shot('mine', 's', { allowed: NOTES, window, scope: null, longSide: 1000 })
    const there: ActStep = { ...click(), on: [10, 10] }
    hands.next = () => {
      hands.touch('opened')
      return { kind: 'sent', kept: true }
    }
    expect(await act(there)).toMatchObject({ stopped: 'seat' })
    await settled()
    expect(account.ways).toEqual({})
  })

  it('goes on where only waking the application did, and leaves it to rest from then on', async () => {
    const { hands, account, window, act } = await opened()
    hands.next = () => {
      hands.touch('woken')
      return { kind: 'sent', kept: true }
    }
    expect(await act(go(window), pick(window))).toMatchObject({
      steps: [{ end: 'done' }, { end: 'done' }],
      stopped: null,
    })
    expect(hands.did.map(step => 'asleep' in step && step.asleep)).toEqual([false, true])
    await settled()
    const row = (app: string) => JSON.stringify(['native wake', 'paper', app, '1'])
    expect(account.ways).toEqual({ [row('key.notes')]: 'woken' })
    // Nearly all the others need it.
    const other = { key: 'other', version: '1', system: 'paper' }
    expect(isOff([row('a'), row('b'), row('c')], other, 'native wake')).toBe(false)
    expect(isOff([row('other')], other, 'native wake')).toBe(true)
  })

  it('ends the batch where that was seen only after something was sent, and turns off no way for it', async () => {
    const { hands, account, window, act } = await opened()
    hands.next = () => {
      hands.touch('woken late')
      return { kind: 'sent', kept: true }
    }
    expect(await act(go(window), pick(window))).toMatchObject({
      steps: [{ end: 'done' }, { end: 'not-done' }],
      stopped: 'seat',
    })
    hands.next = () => ({ kind: 'sent', kept: true })
    expect((await act(go(window))).steps).toMatchObject([{ end: 'done' }])
    expect(hands.did.map(step => 'asleep' in step && step.asleep)).toEqual([false, true])
    await settled()
    expect(Object.keys(account.ways)).toEqual([
      JSON.stringify(['native wake', 'paper', 'key.notes', '1']),
    ])
  })

  it('has the window hear a key first also in a page, and a press there as it is', () => {
    const page = [at(seen('web', 'web area', ''), 0), at(seen('go', 'button', 'Go'), 1)]
    const press: ActStep = { do: 'press', key: 'p', held: ['cmd'] }
    expect(wayOf(press, [], page)).toMatchObject({ step: { do: 'key', turn: true } })
    expect(wayOf(click(), [on('go')], page)).toMatchObject({ step: { do: 'click', turn: false } })
  })

  it('stays off with the next holder, for this version of the application on this system', () => {
    const cell = 'native pick'
    const row = (key: string, version = '1', system = 'paper') =>
      JSON.stringify([cell, system, key, version])
    const app = { key: 'a', version: '1', system: 'paper' }
    expect(isOff([row('a')], app, cell)).toBe(true)
    expect(isOff([row('a')], app, 'page pick')).toBe(false)
    expect(isOff([row('a', '0')], app, cell)).toBe(false)
    expect(isOff([row('a', '1', 'older')], app, cell)).toBe(false)
    expect(isOff([row('b')], app, cell)).toBe(false)
    expect(isOff([row('b'), row('b', '2')], app, cell)).toBe(false)
    // Twice in others: it is the way and not the application.
    expect(isOff([row('b'), row('c')], app, cell)).toBe(true)
    const control = 'native pick · button · Go'
    const ofIt = (key: string) => JSON.stringify([control, 'paper', key, '1'])
    expect(isOff([ofIt('a')], app, control)).toBe(true)
    expect(isOff([ofIt('b'), ofIt('c')], app, control)).toBe(false)
  })

  it('is told apart by the surface it was on', () => {
    const inPage = wayOf(click(), [on('link')], ELEMENTS)
    const inPicture = wayOf(click(), [POINT], ELEMENTS)
    const inSwiftUi = [at(seen('h', 'hosting view', ''), 0), at(seen('b', 'button', 'Go'), 1)]
    const swift = wayOf(click(), [on('b')], inSwiftUi)
    if ([inPage, inPicture, swift].some(one => typeof one === 'string')) throw new Error()
    expect(cellOf(inPage as Way, ELEMENTS)).toBe('page click')
    expect(cellOf(inPicture as Way, ELEMENTS)).toBe('picture click')
    expect(cellOf(swift as Way, inSwiftUi)).toBe('swiftui click')
    expect(cellOf(wayOf({ do: 'menu', path: ['a', 'b'], on: null }, [], []) as Way, [])).toBe(
      'native menu',
    )
  })
})
