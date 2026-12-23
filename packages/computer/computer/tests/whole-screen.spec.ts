import type { Denied, DesktopScreen, ListChange } from '@omne-harness/computer-contract'
import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { Desktop, listFor, type AppFacts, type Exclusion, type ShownWindow } from '../src/index.ts'
import { placeOf, seenIn } from '../src/pictured.ts'
import { appFacts, scriptedDesktop, scriptedEyes, type ScriptedApp } from '../src/testing.ts'

const WEB: Exclusion = { what: { opens: 'web-addresses' }, by: 'assembly', words: 'Another way.' }
const MINE: Exclusion = { what: { app: 'key.app' }, by: 'tenant', words: null }
const at = {
  window: '1',
  layer: 0,
  opacity: 1,
  shared: true,
  bounds: { x: 0, y: 0, width: 10, height: 10 },
}
const ofApp = (facts: Partial<AppFacts>, layer = 0): ShownWindow => ({
  ...at,
  layer,
  of: 'app',
  app: appFacts('App', facts),
  run: 'app#1',
})
const NEVER: ReadonlySet<string> = new Set()

describe('which windows are drawn in a picture of a whole screen', () => {
  it.each<[string, ShownWindow, string]>([
    ['an ordinary application', ofApp({}), 'drawn'],
    ['a menu of an ordinary application', ofApp({}, 101), 'drawn'],
    ['a terminal', ofApp({ runsScripts: true }), 'drawn'],
    ['one for money', ofApp({ category: 'public.app-category.finance' }), 'drawn'],
    ['a browser', ofApp({ opensWebAddresses: true }), 'drawn'],
    ['one that gives passwords', ofApp({ givesPasswords: true }), 'left-out'],
    ['the keychain of the system', ofApp({ part: 'secrets' }), 'left-out'],
    ['a box in which the system asks', ofApp({ part: 'authorization' }, 1000), 'left-out'],
    ['one of our own', ofApp({ ours: true }), 'never'],
    [
      'one of our own that asks to be in no picture',
      { ...ofApp({ ours: true }), shared: false },
      'never',
    ],
    ['a notification while it shows', { ...at, of: 'notices', layer: 21 }, 'never'],
    ['what the person put on the background', { ...at, of: 'notices', layer: -9 }, 'drawn'],
    ['the background and the menu bar', { ...at, of: 'system', layer: 24 }, 'drawn'],
    ['a program of the system nobody knows', { ...at, of: 'unknown-system' }, 'left-out'],
    ['a plain window of nobody', { ...at, of: 'nobody' }, 'drawn'],
    ['a window that asks to be in no picture', { ...ofApp({}), shared: false }, 'left-out'],
    ['a floating window of nobody', { ...at, of: 'nobody', layer: 3 }, 'left-out'],
  ])('%s: %3$s', (_name, window, place) => {
    expect(placeOf(window, [WEB], NEVER)).toBe(place)
  })

  it('leaves out what the tenant listed or denied, though the assembly listed it too', () => {
    const browser = { opensWebAddresses: true }
    expect(placeOf(ofApp(browser), [WEB, MINE], NEVER)).toBe('left-out')
    expect(placeOf(ofApp(browser), [WEB], new Set(['key.app']))).toBe('left-out')
  })
})

describe('seenIn', () => {
  const screen: DesktopScreen = {
    id: '2',
    name: 'Left',
    primary: false,
    pixels: { width: 200, height: 100 },
    scale: 2,
    origin: { x: -100, y: 10 },
  }
  const all = { x: 0, y: 0, ...screen.pixels }
  const window = (x: number, y: number, opacity = 1): ShownWindow => ({
    ...at,
    of: 'nobody',
    opacity,
    bounds: { x, y, width: 10, height: 10 },
  })

  it('counts by the place of the screen on the desktop, in points, and not what only touches it or is clear', () => {
    expect(seenIn(window(-100, 10), screen, all)).toBe(true)
    expect(seenIn(window(-10, 50), screen, all)).toBe(true)
    expect(seenIn(window(0, 10), screen, all)).toBe(false)
    expect(seenIn(window(-110, 10), screen, all)).toBe(false)
    expect(seenIn(window(-100, 60), screen, all)).toBe(false)
    expect(seenIn(window(-100, 0), screen, all)).toBe(false)
    expect(seenIn(window(-50, 30, 0.05), screen, all)).toBe(false)
  })

  it('counts only what is in the part that was asked for', () => {
    const part = { x: 100, y: 0, width: 20, height: 20 }
    expect(seenIn(window(-50, 10), screen, part)).toBe(true)
    expect(seenIn(window(-90, 10), screen, part)).toBe(false)
  })
})

describe('the list that holds for a tenant', () => {
  const change = fc.record<ListChange>({
    change: fc.constantFrom('keep-out', 'let-in'),
    key: fc.constantFrom('key.a', 'key.b', 'opens:web-addresses'),
    name: fc.constant('x'),
  })
  const given: readonly Exclusion[] = [WEB, { what: { app: 'key.a' }, by: 'assembly', words: null }]

  it('has every entry of the assembly that was not let in, whatever else the tenant did', () => {
    fc.assert(
      fc.property(fc.array(change), changes => {
        const letIn = changes.filter(each => each.change === 'let-in').map(({ key }) => key)
        const held = listFor(given, changes).filter(({ by }) => by === 'assembly')
        expect(held).toEqual(
          given.filter(
            ({ what }) => !letIn.includes('app' in what ? what.app : 'opens:web-addresses'),
          ),
        )
      }),
    )
  })
})

describe('taking a picture of a whole screen', () => {
  const app = (name: string, facts: Partial<AppFacts> = {}, sites: readonly string[] = []) =>
    ({
      facts: appFacts(name, facts),
      run: `${name}#1`,
      windows: (sites.length === 0 ? [''] : sites).map((site, index) => ({
        id: `${name}${String(index)}`,
        title: name,
        elements: [],
        ...(site === '' ? {} : { site }),
      })),
    }) satisfies ScriptedApp

  function world(apps: ScriptedApp[], denied: readonly Denied[] | 'unread' = []) {
    const paper = scriptedDesktop(apps)
    const desktop = new Desktop({
      eyes: scriptedEyes(paper),
      owner: async () => 'mine',
      given: [WEB],
      tenant: {
        changes: async () => [],
        denied: async () => (denied === 'unread' ? undefined : denied),
      },
      now: () => '2026-01-01T00:00:00Z',
    })
    const take = async (screen = '1') => {
      const answer = await desktop.screenPicture('mine', { screen, part: null })
      if (answer.kind === 'refused') return answer.refusal
      const { png, ...rest } = answer.value
      return { ...rest, drawn: new TextDecoder().decode(png) }
    }
    return { paper, desktop, take }
  }

  it('draws the rest, and says how many are missing without our own', async () => {
    const { take } = world([
      app('Notes'),
      app('Vault', { givesPasswords: true }),
      app('Omne', { ours: true }),
    ])
    expect(await take()).toEqual({ width: 2000, height: 1200, leftOut: 1, drawn: 'nNotes0' })
  })

  it('leaves out the windows of a denied website and those that cannot be told, and no other', async () => {
    const [A, B] = ['https://a.example', 'https://b.example']
    const surf = app('Surf', { opensWebAddresses: true }, [A, B, ''])
    const { take } = world([surf], [{ app: 'key.surf', site: A }])
    expect(await take()).toMatchObject({ leftOut: 2, drawn: 'nSurf1' })
  })

  it('leaves out every window of an application with a denied website when its windows cannot be asked', async () => {
    const surf = {
      ...app('Surf', { opensWebAddresses: true }, ['https://b.example']),
      withheld: true,
    }
    const { take } = world([surf], [{ app: 'key.surf', site: 'https://a.example' }])
    expect(await take()).toMatchObject({ leftOut: 1, drawn: '' })
  })

  it('takes none while what the person denied cannot be read, or without the permission for the screen', async () => {
    expect(await world([app('Notes')], 'unread').take()).toEqual({
      why: 'away',
      because: 'list-unread',
    })
    const { paper, take } = world([app('Notes')])
    paper.readiness = { kind: 'ready', missing: ['accessibility'] }
    expect(await take()).toMatchObject({ leftOut: 0 })
    paper.readiness = { kind: 'ready', missing: ['screen-recording'] }
    expect(await take()).toEqual({ why: 'needs-permission', missing: ['screen-recording'] })
  })

  it('takes no other screen for one it does not know', async () => {
    const { paper, take } = world([app('Notes')])
    expect(await take('9')).toEqual({ why: 'closed' })
    expect(paper.asked).toEqual([])
  })

  it('tells the person what they can add, what was given and what they denied, by the names they know', async () => {
    const { desktop } = world(
      [app('Notes'), app('Vault', { givesPasswords: true })],
      [
        { app: 'key.notes', site: null },
        { app: 'key.gone', site: 'https://a.example' },
      ],
    )
    expect(await desktop.keepOut('mine')).toEqual({
      kind: 'given',
      value: {
        apps: [{ key: 'key.notes', name: 'Notes', running: true }],
        given: [
          {
            key: 'opens:web-addresses',
            kind: 'web-addresses',
            name: null,
          },
        ],
        denied: [
          { key: 'key.notes', name: 'Notes', site: null },
          { key: 'key.gone', name: 'key.gone', site: 'https://a.example' },
        ],
      },
    })
  })
})
